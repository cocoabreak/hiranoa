import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectGuide } from "./guide";
import type { DocumentRef } from "$lib/types";

const read = vi.hoisted(() => vi.fn());
vi.mock("$lib/stores/link-preview.svelte", () => ({ readSourceLinkPreview: read }));

const generation = 3;
const docs = (paths: string[]) =>
  new Map(paths.map((path) => ["id:" + path, { sourceId: "guide", path }]));
const ready = (path: string, rawPrefix: string) => ({
  status: "ready",
  path,
  rawPrefix,
  sourceGeneration: generation,
  truncated: false,
});
function check(texts: Record<string, string>, locale = "ja") {
  read.mockImplementation(async (doc: DocumentRef) => ready(doc.path, texts[doc.path]));
  return collectGuide(docs(Object.keys(texts)), generation, locale, () => false);
}

beforeEach(() => {
  read.mockReset();
});

describe("reading guide", () => {
  it("identifies an overview, an index and an introductory link under a shared ZIP directory", async () => {
    const guide = await check({
      "repo/docs/reference.md": "# API",
      "repo/docs/index.md": "[a](../README.md) [b](first%20steps.md)",
      "repo/docs/first steps.md": "# One",
      "repo/README.md":
        "# Repo\n[docs](docs/)\n\n## **はじめに**\n### 手順\n[start](docs/first%20steps.md#one)\n\n## FAQ\n[ref](docs/reference.md)",
    });
    expect(guide?.suggestions).toEqual([
      { id: "id:repo/README.md", reason: "readme" },
      { id: "id:repo/docs/index.md", reason: "readmeIndex" },
      { id: "id:repo/docs/first steps.md", reason: "introLink" },
    ]);
  });

  it.each([
    ["ja", "README.ja.md"],
    ["en", "README-en.markdown"],
  ])("prefers one %s README and does not fill spare slots", async (locale, path) => {
    const guide = await check(
      { "README.md": "", "README.ja.md": "", "README-en.markdown": "", "a.md": "# note" },
      locale
    );
    expect(guide?.suggestions).toEqual([{ id: "id:" + path, reason: "rootReadme" }]);
  });

  it("finds a frontmatter title, a file name and an introduction heading without a README", async () => {
    const guide = await check({
      "a.md": "---\ntitle: Getting started\n---\n# Product",
      "b.md": "## 概要",
      "QuickStart.md": "",
      "log.md": "Introduction",
    });
    expect(guide?.suggestions).toEqual([
      { id: "id:a.md", reason: "title" },
      { id: "id:QuickStart.md", reason: "name" },
      { id: "id:b.md", reason: "heading" },
    ]);
  });

  it("uses only distinct, listed targets and ignores examples, self-links, remote and escaping paths", async () => {
    const guide = await check({
      "a.md":
        "~~~md\n# はじめに\n[example](c.md)\n~~~\n\n[one](b.md) [again](./b.md#more) [self](a.md) [missing](private.md) [external](https://host/c.md) [drive](C:/c.md) [outside](%2e%2e/c.md) ![image](c.md)\n\n<!-- [comment](c.md) -->",
      "b.md": "# B",
      "c.md": "# C",
    });
    expect(guide?.suggestions).toEqual([]);
    expect(read).toHaveBeenCalledTimes(3);
    for (const [current, target] of read.mock.calls) {
      expect(["a.md", "b.md", "c.md"]).toContain(current.path);
      expect(target).toEqual(current);
    }
  });

  it("stops at the section boundary and does not rank an ordinary README link by itself", async () => {
    const guide = await check({
      "README.md": "## Getting Started\n\n## Details\n[x](other.md)",
      "other.md": "# Other",
    });
    expect(guide?.suggestions).toEqual([{ id: "id:README.md", reason: "rootReadme" }]);
  });

  it.each([
    ["docs/a.md", "../"],
    ["a.md", "./"],
    ["a.md", "/"],
  ])("resolves the root index from %s via %s", async (name, target) => {
    const guide = await check({
      [name]: "## はじめに\n[入口](" + target + ")",
      "index.md": "# Home",
    });
    expect(guide?.suggestions[0]).toEqual({ id: "id:index.md", reason: "introLink" });
  });

  it("limits both scanning and parsing, prioritizing a referenced document among 10,000", async () => {
    const notes = Array.from({ length: 9998 }, (_, i) => "note-" + i + ".md");
    const guide = await check({
      ...Object.fromEntries(notes.map((path) => [path, "a".repeat(8192) + "\n# はじめに"])),
      "README.md": "## はじめに\n[start](z/x.md)",
      "z/x.md": "# X",
    });
    expect(read).toHaveBeenCalledTimes(12);
    expect(guide?.suggestions).toEqual([
      { id: "id:README.md", reason: "rootReadme" },
      { id: "id:z/x.md", reason: "introLink" },
    ]);
  });

  it("can use a nested README as a linked index and stops at three suggestions", async () => {
    const guide = await check({
      "README.ja.md": "[目次](docs/README.md)\n\n## はじめに\n[手順](a.md)",
      "README.md": "# English",
      "docs/README.md": "[a](../a.md) [b](../QuickStart.md)",
      "a.md": "# A",
      "QuickStart.md": "# First steps",
    });
    expect(guide?.suggestions).toEqual([
      { id: "id:README.ja.md", reason: "rootReadme" },
      { id: "id:docs/README.md", reason: "readmeIndex" },
      { id: "id:a.md", reason: "introLink" },
    ]);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("keeps the preferred translation even if the introduction links to another edition", async () => {
    const guide = await check({
      "README.md": "## はじめに\n[入門](docs/README.md)",
      "docs/README.md": "# English",
      "docs/README.ja.md": "[a](a.md) [b](b.md)",
      "docs/a.md": "# A",
      "docs/b.md": "# B",
    });
    expect(guide?.suggestions).toEqual([
      { id: "id:README.md", reason: "rootReadme" },
      { id: "id:docs/README.ja.md", reason: "index" },
    ]);
  });

  it("falls back to a readable translation if the preferred README cannot be read", async () => {
    read.mockRejectedValueOnce(new Error("gone")).mockResolvedValueOnce(ready("README.md", ""));
    const guide = await collectGuide(
      docs(["README.md", "README.ja.md"]),
      generation,
      "ja",
      () => false
    );
    expect(guide?.suggestions).toEqual([{ id: "id:README.md", reason: "rootReadme" }]);
  });

  it("ignores a cut line, rejects a different response path and skips unreadable entries", async () => {
    read
      .mockRejectedValueOnce(new Error("unreadable"))
      .mockResolvedValueOnce({ status: "missing", sourceGeneration: generation })
      .mockResolvedValueOnce(ready("other.md", "# はじめに"))
      .mockResolvedValueOnce({ ...ready("c.md", "# Getting started"), truncated: true })
      .mockResolvedValueOnce(ready("d.md", "# Overview"));
    const guide = await collectGuide(
      docs(["README.md", "a.md", "b.md", "c.md", "d.md"]),
      generation,
      "ja",
      () => false
    );
    expect(guide).toEqual({
      examined: 2,
      failed: 3,
      suggestions: [{ id: "id:d.md", reason: "title" }],
    });
  });

  it("discards the entire report when the ZIP changes", async () => {
    read
      .mockResolvedValueOnce(ready("README.md", ""))
      .mockResolvedValueOnce({ ...ready("notes.md", ""), sourceGeneration: generation + 1 });
    expect(
      await collectGuide(docs(["README.md", "notes.md", "z.md"]), generation, "ja", () => false)
    ).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
