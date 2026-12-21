import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu } from "@tauri-apps/api/menu";
import { toggleDirectory } from "$lib/actions/explorer-actions";
import { openExternalEditor, openSourceMarkdown } from "$lib/actions/file-actions";
import { captureOpenTarget, captureOtherTarget } from "$lib/actions/workspace-actions";
import { i18n } from "$lib/i18n/index.svelte";
import { openOtherPaneLabel } from "$lib/pane-labels";
import { explorerStore } from "$lib/stores/explorer.svelte";
import type { DocumentSourceInfo, FileEntry } from "$lib/types";
import FileTree from "./FileTree.svelte";

const popup = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/menu", () => ({
  MenuItem: { new: vi.fn(async (options) => options) },
  Menu: { new: vi.fn(async () => ({ popup })) },
}));
vi.mock("$lib/actions/explorer-actions", () => ({ toggleDirectory: vi.fn() }));
vi.mock("$lib/actions/file-actions", () => ({
  openSourceMarkdown: vi.fn(),
  openExternalEditor: vi.fn(),
}));
vi.mock("$lib/actions/workspace-actions", () => ({
  captureOpenTarget: vi.fn(() => ({ paneId: "current" })),
  captureOtherTarget: vi.fn(() => ({ paneId: "other" })),
}));

const file = { sourceId: "notes", path: "guide/index.md" };

function setup(kind: DocumentSourceInfo["kind"] = "native") {
  const native = kind === "native";
  const source: DocumentSourceInfo = {
    id: file.sourceId,
    kind,
    label: "notes",
    nativePath: native ? "D:/notes" : "D:/notes.zip",
    capabilities: {
      watch: native ? "entries" : "container",
      externalEditor: native,
      respectGitignore: native,
      fullTextSearch: true,
      wikiLinks: true,
    },
  };
  const folder: FileEntry = {
    name: "guide",
    path: "guide",
    document: { sourceId: source.id, path: "guide" },
    isDir: true,
    isHidden: false,
    children: [
      { name: "index.md", path: file.path, document: file, isDir: false, isHidden: false },
    ],
  };
  explorerStore.setRoot(source.nativePath, [folder], source);
  explorerStore.expandDir(folder.path);
  const view = render(FileTree);
  const item = view.getByRole("treeitem", { name: "index.md" });
  const row = view.getByText("index.md");
  item.focus();
  return { item, row, source };
}

describe("FileTree の子ファイルの操作", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => explorerStore.clear());

  it.each([
    ["click", false],
    ["click", true],
    ["Enter", false],
    ["Enter", true],
    [" ", false],
  ] as const)("%s (Shift=%s) で親を開閉せず指定のペインに一度だけ開く", async (key, shiftKey) => {
    const { item, row, source } = setup();
    if (key === "click") await fireEvent.click(row, { shiftKey });
    else await fireEvent.keyDown(item, { key, shiftKey });
    expect(captureOpenTarget).toHaveBeenCalledTimes(shiftKey ? 0 : 1);
    expect(captureOtherTarget).toHaveBeenCalledTimes(shiftKey ? 1 : 0);
    expect(openSourceMarkdown).toHaveBeenCalledExactlyOnceWith(file, source, undefined, {
      paneId: shiftKey ? "other" : "current",
    });
    expect(toggleDirectory).not.toHaveBeenCalled();
  });

  it.each(["native", "zip"] as const)(
    "%s の Shift+F10 と右クリックは同じメニューを開く",
    async (kind) => {
      const { item, row, source } = setup(kind);
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(12, 80, 200, 24));
      expect(await fireEvent.keyDown(item, { key: "F10", shiftKey: true })).toBe(false);
      await waitFor(() => expect(popup).toHaveBeenCalledTimes(1));
      expect(popup).toHaveBeenCalledWith(expect.objectContaining({ x: 12, y: 104 }));
      expect(await fireEvent.contextMenu(row)).toBe(false);
      await waitFor(() => expect(popup).toHaveBeenCalledTimes(2));
      expect(popup).toHaveBeenLastCalledWith(undefined);
      expect(Menu.new).toHaveBeenCalledTimes(2);
      expect(openSourceMarkdown).not.toHaveBeenCalled();
      const labels = [openOtherPaneLabel()];
      if (kind === "native") labels.push(i18n.m.contextMenu.openExternalEditor);
      for (const [options] of vi.mocked(Menu.new).mock.calls) {
        const items = options?.items as Array<{ text: string; action: () => void }>;
        expect(items.map((entry) => entry.text)).toEqual(labels);
        vi.mocked(openSourceMarkdown).mockClear();
        vi.mocked(openExternalEditor).mockClear();
        items[0].action();
        expect(openSourceMarkdown).toHaveBeenCalledExactlyOnceWith(file, source, undefined, {
          paneId: "other",
        });
        if (kind === "native") {
          items[1].action();
          expect(openExternalEditor).toHaveBeenCalledExactlyOnceWith("D:/notes/guide/index.md");
        }
      }
      expect(toggleDirectory).not.toHaveBeenCalled();
    }
  );

  it("履歴の Alt+矢印はツリーで消費しない", async () => {
    const { item } = setup();
    const listener = vi.fn();
    window.addEventListener("keydown", listener);
    try {
      for (const key of ["ArrowLeft", "ArrowRight"]) {
        expect(await fireEvent.keyDown(item, { key, altKey: true })).toBe(true);
        expect(item).toHaveFocus();
      }
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("keydown", listener);
    }
  });
});
