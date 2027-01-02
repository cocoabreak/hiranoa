import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QuickOpen from "./QuickOpen.svelte";
import { explorerStore } from "$lib/stores/explorer.svelte";
import { pickerStore } from "$lib/stores/picker.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import type { DocumentSourceInfo } from "$lib/types";

const { invokeMock, openSourceMarkdownMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  openSourceMarkdownMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("$lib/actions/file-actions", () => ({ openSourceMarkdown: openSourceMarkdownMock }));

const source: DocumentSourceInfo = {
  id: "source-quick-open",
  kind: "native",
  label: "notes",
  nativePath: "D:/notes",
  generation: 0,
  capabilities: {
    watch: "entries",
    externalEditor: true,
    respectGitignore: true,
    fullTextSearch: true,
    wikiLinks: true,
  },
};

beforeEach(() => {
  i18n.setLocale("ja");
  pickerStore.openQuickOpen();
  explorerStore.setRoot(source.nativePath, [], source);
  invokeMock.mockReset();
  openSourceMarkdownMock.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  explorerStore.clear();
  pickerStore.close();
});

describe("QuickOpen", () => {
  it("lists the current source and opens a selected document through the existing action", async () => {
    invokeMock.mockResolvedValue([
      { sourceId: source.id, path: "docs/Guide.md" },
      { sourceId: source.id, path: "README.md" },
    ]);
    render(QuickOpen);

    expect(await screen.findByText("Guide.md")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_source_markdown_documents", {
      sourceId: source.id,
      showHiddenFiles: false,
      respectGitignore: true,
    });

    await fireEvent.click(screen.getByText("Guide.md"));

    await waitFor(() =>
      expect(openSourceMarkdownMock).toHaveBeenCalledWith(
        { sourceId: source.id, path: "docs/Guide.md" },
        source
      )
    );
    expect(pickerStore.mode).toBeNull();
  });

  it("explains that an Explorer source is required", () => {
    explorerStore.clear();
    render(QuickOpen);
    expect(screen.getByText("先にフォルダーまたはアーカイブを開いてください")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("Reading Guide", () => {
  const document = { sourceId: source.id, path: "README.md" };
  const note = { sourceId: source.id, path: "note.md" };
  function listing(
    documents: (typeof document)[],
    entryLimit: number | null = null,
    incomplete = false
  ) {
    return { documents, entryLimit, incomplete };
  }
  const ready = {
    status: "ready",
    path: document.path,
    sourceGeneration: 0,
    truncated: false,
    rawPrefix: "# 説明",
  };

  beforeEach(() => pickerStore.openReadingGuide());

  it("opens only a verified selection and exposes the reason and partial failure", async () => {
    invokeMock
      .mockResolvedValueOnce(listing([document, note, { sourceId: "elsewhere", path: "index.md" }]))
      .mockResolvedValueOnce(ready)
      .mockRejectedValueOnce(new Error("missing"));
    render(QuickOpen, { guide: true });
    const option = await screen.findByRole("option", { name: /README.md.*最上位/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("status")).toHaveTextContent("読み取れなかった 1 件");
    expect(screen.getByRole("status")).not.toHaveTextContent("探索上限");
    expect(invokeMock).toHaveBeenCalledTimes(3);
    expect(invokeMock).toHaveBeenCalledWith("read_source_link_preview", {
      current: document,
      target: document,
      readingGuide: true,
    });
    expect(openSourceMarkdownMock).not.toHaveBeenCalled();
    await fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(openSourceMarkdownMock).toHaveBeenCalledWith(document, source);
    expect(pickerStore.mode).toBeNull();
  });

  it("keeps the scan limit in the accessible description while filtering", async () => {
    invokeMock.mockResolvedValueOnce(listing([document], 10000)).mockResolvedValueOnce(ready);
    render(QuickOpen, { guide: true });
    await screen.findByRole("option");
    expect(invokeMock).toHaveBeenCalledWith("list_source_markdown_documents", {
      sourceId: source.id,
      showHiddenFiles: false,
      respectGitignore: true,
      readingGuide: true,
    });
    const filter = screen.getByRole("combobox");
    expect(filter).toHaveAccessibleDescription(/1 文書の先頭を確認.*探索上限（10,000件）/);
    await fireEvent.input(filter, { target: { value: "zzzz" } });
    expect(screen.getByRole("status")).toHaveTextContent(i18n.m.picker.noResults);
    expect(filter).toHaveAccessibleDescription(/探索上限（10,000件）/);
    await fireEvent.input(filter, { target: { value: "" } });
    await fireEvent.keyDown(filter, { key: "Enter" });
    expect(openSourceMarkdownMock).toHaveBeenCalledWith(document, source);
  });

  it.each([10000, null])("qualifies empty listings when a scan was partial (%s)", async (limit) => {
    invokeMock.mockResolvedValueOnce(listing([], limit, limit === null));
    render(QuickOpen, { guide: true });
    await screen.findByText(i18n.m.readingGuide.noScannedDocuments);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      limit ? "探索上限（10,000件）" : i18n.m.readingGuide.incomplete
    );
    if (!limit) expect(status).not.toHaveTextContent("探索上限");
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("reveals misleading spaces and direction controls but opens the original listed path", async () => {
    const file = { ...document, path: "A  B" + String.fromCharCode(0x202e) + ".md" };
    invokeMock
      .mockResolvedValueOnce(listing([file]))
      .mockResolvedValueOnce({ ...ready, path: file.path, rawPrefix: "# はじめに" });
    render(QuickOpen, { guide: true });
    await fireEvent.click(await screen.findByRole("option", { name: /A␠␠B⟨U\+202E⟩.md/ }));
    expect(openSourceMarkdownMock).toHaveBeenCalledWith(file, source);
  });

  it.each(["A  B.md", "A␠␠B.md", " A⟨U+202E⟩.md"])(
    "keeps lookalike paths distinct when opening %s",
    async (path) => {
      const files = ["A  B.md", "A␠␠B.md", " A⟨U+202E⟩.md"].map((path) => ({ ...document, path }));
      invokeMock
        .mockResolvedValueOnce(listing(files))
        .mockImplementation(async (_, { target }) => ({
          ...ready,
          path: target.path,
          rawPrefix: "# はじめに",
        }));
      render(QuickOpen, { guide: true });
      const labels = ["A␠␠B.md", "A⟨U+2420⟩⟨U+2420⟩B.md", "␠A⟨U+27E8⟩U+202E⟩.md"];
      const options = await screen.findAllByRole("option");
      expect(options).toHaveLength(3);
      for (const label of labels) expect(screen.getByText(label)).toBeInTheDocument();
      await fireEvent.click(
        screen.getByText(labels[files.findIndex((file) => file.path === path)])
      );
      expect(openSourceMarkdownMock).toHaveBeenCalledWith({ ...document, path }, source);
    }
  );

  it("stops probing and discards late responses on a source change", async () => {
    const pending = Promise.withResolvers<unknown>();
    invokeMock
      .mockResolvedValueOnce(listing([document, note], 10000))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(listing([]));
    render(QuickOpen, { guide: true });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    explorerStore.updateSource({ ...source, generation: 1 });
    await screen.findByText(i18n.m.picker.noDocuments);
    pending.resolve(ready);
    await fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(screen.getByRole("status")).not.toHaveTextContent("探索上限");
    expect(invokeMock).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("option")).toBeNull();
    expect(openSourceMarkdownMock).not.toHaveBeenCalled();
  });

  it("returns focus to the filter when a focused option disappears on reload", async () => {
    invokeMock
      .mockResolvedValueOnce(listing([document], 10000))
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(listing([]));
    render(QuickOpen, { guide: true });
    const option = await screen.findByRole("option");
    option.focus();
    expect(option).toHaveFocus();
    explorerStore.updateSource({ ...source, generation: 1 });
    await screen.findByText(i18n.m.picker.noDocuments);
    const filter = screen.getByRole("combobox");
    expect(filter).toHaveFocus();
    expect(filter).not.toHaveAccessibleDescription(/探索上限/);
    await fireEvent.keyDown(filter, { key: "Escape" });
    expect(pickerStore.mode).toBeNull();
  });

  it("does not resume reading after the dialog is closed", async () => {
    const pending = Promise.withResolvers<unknown>();
    invokeMock
      .mockResolvedValueOnce(listing([document, note]))
      .mockReturnValueOnce(pending.promise);
    const { unmount } = render(QuickOpen, { guide: true });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    unmount();
    pending.resolve(ready);
    await pending.promise;
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it.each(["missing", "noClues"])("explains empty results in English (%s)", async (kind) => {
    i18n.setLocale("en");
    invokeMock
      .mockResolvedValueOnce(listing([note], 10000))
      .mockResolvedValueOnce(
        kind === "missing"
          ? { status: "missing", sourceGeneration: 0 }
          : { ...ready, path: note.path }
      );
    render(QuickOpen, { guide: true });
    await screen.findByText(
      kind === "missing" ? i18n.m.readingGuide.failed : i18n.m.readingGuide.noClues
    );
    expect(screen.getByRole("status")).toHaveTextContent("10,000 entries");
    expect(screen.queryByRole("option")).toBeNull();
  });
});
