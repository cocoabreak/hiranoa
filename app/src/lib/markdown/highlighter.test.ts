import { expect, it, vi } from "vitest";
import { createHighlighterCore } from "shiki/core";
import { renderMarkdown } from "./engine";

vi.mock("shiki/core", { spy: true });

it("Markdown例のtext・console・未知の言語で他の文法をまとめて読み込まない", async () => {
  const body = ["text", "console", "unknown"].map((name) => `~~~${name}\nplain\n~~~`).join("\n");
  const options = { renderers: {}, codeTheme: "dark-plus", showLineNumbers: false };
  await renderMarkdown(`~~~~markdown\n${body}\n~~~~`, options);
  expect(createHighlighterCore).toHaveBeenCalledTimes(1);
  const core = await vi.mocked(createHighlighterCore).mock.results[0].value;
  expect(core.getLoadedLanguages().toSorted()).toEqual(["markdown", "md"]);
  expect(core.getLoadedThemes()).toEqual(["dark-plus"]);
});
