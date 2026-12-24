import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/svelte";
import { invoke } from "@tauri-apps/api/core";
import FileTree from "$lib/components/FileTree.svelte";
import { listSourceEntries } from "$lib/document-sources";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { authorizeFolderPath } from "./security";
import { syncDirWatches } from "./explorer-actions";
import { focusReadingTarget, focusTrap } from "./focus-trap";
import { panels } from "./panels.svelte";
import { openArchive, openFolder, openFolderDialog } from "./dialog-actions";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { explorerStore } from "$lib/stores/explorer.svelte";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./panels.svelte", () => ({ panels: { show: vi.fn(), compact: false } }));
vi.mock("./security", () => ({
  authorizeFolderPath: vi.fn(async () => true),
  authorizeArchivePath: async () => true,
}));
vi.mock("./explorer-actions", () => ({ syncDirWatches: vi.fn(async () => {}) }));
vi.mock("./file-actions", () => ({ openMarkdownFile: vi.fn() }));
vi.mock("$lib/recent-store", () => ({ saveRecent: vi.fn() }));
vi.mock("$lib/document-sources", () => ({
  rootDocument: () => ({ path: "", sourceId: "test" }),
  registerNativeSource: async (path: string) => ({ id: "test", kind: "native", nativePath: path }),
  listSourceEntries: vi.fn(async () => []),
}));
vi.mock("$lib/document-resources", () => ({
  ensureWatch: async () => {},
  releaseArchive: async () => {},
  withRegisteredArchive: (
    path: string,
    _tabs: unknown,
    run: (source: object) => Promise<boolean>
  ) => run({ id: "test", kind: "zip", nativePath: path }),
}));

beforeEach(() => {
  explorerStore.clear();
  vi.clearAllMocks();
});

describe("フォルダーの選択後のフォーカス", () => {
  const opener = document.createElement("button");
  const entries = [".hidden.md", "first.md", "next.md"].map((name) => ({
    name,
    path: name,
    document: { path: name, sourceId: "test" },
    isDir: false,
    isHidden: name.startsWith("."),
  }));

  beforeEach(() => {
    document.body.append(opener);
    opener.focus();
    vi.mocked(invoke).mockResolvedValue("/notes");
    vi.mocked(listSourceEntries).mockResolvedValue(entries);
  });

  afterEach(() => {
    opener.remove();
    vi.restoreAllMocks();
  });

  it("新しいツリーの先頭の表示行から矢印で移動し、同じフォルダーでは操作行に戻る", async () => {
    vi.mocked(panels.show).mockImplementationOnce(() => {
      render(FileTree);
    });
    await openFolderDialog();
    const first = screen.getByRole("treeitem", { name: "first.md" });
    expect(first).toHaveFocus();
    await fireEvent.keyDown(first, { key: "ArrowDown" });
    const next = screen.getByRole("treeitem", { name: "next.md" });
    expect(next).toHaveFocus();
    opener.focus();
    await openFolderDialog();
    expect(next).toHaveFocus();
  });

  it("表示行がなければ空の案内に移る", async () => {
    vi.mocked(listSourceEntries).mockResolvedValueOnce(entries.slice(0, 1));
    render(FileTree);
    await openFolderDialog();
    const empty = screen.getByRole("treeitem");
    expect(empty).toHaveAttribute("aria-disabled", "true");
    expect(empty).toHaveFocus();
  });

  it("取り消し、許可の拒否、読み込み失敗では既存のツリーに移らない", async () => {
    await openFolder("/old");
    render(FileTree);
    vi.mocked(invoke).mockResolvedValueOnce(null);
    await openFolderDialog();
    expect(opener).toHaveFocus();
    vi.mocked(authorizeFolderPath).mockResolvedValueOnce(false);
    await openFolderDialog();
    expect(opener).toHaveFocus();
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.mocked(listSourceEntries).mockRejectedValueOnce(new Error("unavailable"));
    await openFolderDialog();
    expect(alert).toHaveBeenCalledOnce();
    expect(opener).toHaveFocus();
    expect(explorerStore.rootPath).toBe("/old");
  });

  it("復元やパス指定だけで本文から移らない", async () => {
    render(FileTree);
    sessionRestorePromptStore.beginRestore();
    try {
      await openFolder("/restored");
      expect(opener).toHaveFocus();
    } finally {
      sessionRestorePromptStore.endRestore();
    }
    await openFolder("/notes");
    expect(opener).toHaveFocus();
  });

  it.each([false, true])(
    "取り消すと一時的な本文の操作位置と枠に戻る（ビュー破棄 %s）",
    async (disposed) => {
      const root = document.createElement("article");
      const heading = document.createElement("h2");
      const lifetime = new AbortController();
      root.append(heading);
      document.body.append(root);
      try {
        focusReadingTarget(heading, lifetime.signal);
        root.toggleAttribute("data-reading-focus", true);
        vi.mocked(invoke).mockImplementationOnce(async () => {
          heading.blur();
          root.removeAttribute("data-reading-focus");
          if (disposed) lifetime.abort();
          return null;
        });
        await openFolderDialog();
        expect(document.activeElement).toBe(disposed ? document.body : heading);
        expect(root.hasAttribute("data-reading-focus")).toBe(!disposed);
      } finally {
        lifetime.abort();
        root.remove();
      }
    }
  );

  it.each(["先に成功", "後に成功", "後に失敗"])(
    "最初の一覧取得が%sしても、最後に選んだフォルダーだけを表示する",
    async (order) => {
      render(FileTree);
      const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
      const first = Promise.withResolvers<typeof entries>();
      const last = Promise.withResolvers<typeof entries>();
      vi.mocked(listSourceEntries)
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(last.promise);
      vi.mocked(invoke).mockResolvedValueOnce("/first").mockResolvedValueOnce("/last");
      const earlier = openFolderDialog();
      await vi.waitFor(() => expect(listSourceEntries).toHaveBeenCalledOnce());
      const later = openFolderDialog();
      await vi.waitFor(() => expect(listSourceEntries).toHaveBeenCalledTimes(2));
      if (order === "先に成功") {
        first.resolve([]);
        await earlier;
        last.resolve(entries);
      } else {
        last.resolve(entries);
        await later;
        if (order === "後に失敗") first.reject(new Error("unavailable"));
        else first.resolve([]);
      }
      await Promise.all([earlier, later]);
      expect(alert).not.toHaveBeenCalled();
      expect(explorerStore.rootPath).toBe("/last");
      expect(panels.show).toHaveBeenCalledOnce();
      expect(screen.getByRole("treeitem", { name: "first.md" })).toHaveFocus();
    }
  );

  it("一覧取得中にZIPが開かれたら上書きしない", async () => {
    vi.mocked(listSourceEntries).mockImplementationOnce(async () => {
      await openArchive("/archive.zip");
      return entries;
    });
    await openFolderDialog();
    expect(explorerStore.rootPath).toBe("/archive.zip");
    expect(panels.show).toHaveBeenCalledOnce();
    expect(opener).toHaveFocus();
  });

  it.each(["layout", "root", "focus", "key"] as const)(
    "監視の同期中に %s が変われば移らない",
    async (change) => {
      const other = document.createElement("button");
      document.body.append(other);
      try {
        render(FileTree);
        vi.mocked(syncDirWatches).mockImplementationOnce(async () => {
          if (change === "layout") workspaceStore.invalidateLayout();
          if (change === "root") explorerStore.setRoot("/other", entries);
          if (change === "focus") other.focus();
          if (change === "key")
            opener.dispatchEvent(
              new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true })
            );
        });
        await openFolderDialog();
        expect(change === "focus" ? other : opener).toHaveFocus();
        expect(panels.show).not.toHaveBeenCalled();
      } finally {
        other.remove();
      }
    }
  );

  it.each([false, true])(
    "一時パネルを開く前に、検索欄への移動を優先する（検索開始 %s）",
    async (searching) => {
      const drawer = document.createElement("div");
      drawer.setAttribute("role", "dialog");
      drawer.append(document.createElement("button"));
      const input = document.createElement("input");
      const heading = document.createElement("h2");
      const lifetime = new AbortController();
      document.body.append(drawer, input, heading);
      focusReadingTarget(heading, lifetime.signal);
      heading.toggleAttribute("data-reading-focus", true);
      heading.addEventListener("blur", () => heading.removeAttribute("data-reading-focus"));
      vi.mocked(invoke).mockImplementationOnce(async () => {
        heading.blur();
        return "/notes";
      });
      Object.assign(panels, { compact: true });
      let trap: ReturnType<typeof focusTrap> | undefined;
      if (searching) vi.mocked(syncDirWatches).mockImplementationOnce(async () => input.focus());
      vi.mocked(panels.show).mockImplementationOnce(() => {
        render(FileTree, { target: drawer });
        trap = focusTrap(drawer, { onEscape: vi.fn(), panelDrawer: true });
      });
      try {
        await openFolderDialog();
        if (searching) {
          expect(input).toHaveFocus();
          expect(panels.show).not.toHaveBeenCalled();
          return;
        }
        expect(screen.getByRole("treeitem", { name: "first.md" })).toHaveFocus();
        trap?.destroy();
        trap = undefined;
        expect(heading).toHaveFocus();
        expect(heading).toHaveAttribute("data-reading-focus");
      } finally {
        trap?.destroy();
        drawer.remove();
        input.remove();
        lifetime.abort();
        heading.remove();
        Object.assign(panels, { compact: false });
        vi.mocked(panels.show).mockReset();
      }
    }
  );

  it("別のダイアログが操作中なら外に移らない", async () => {
    render(FileTree);
    const trap = focusTrap(opener, { onEscape: vi.fn() });
    try {
      await openFolderDialog();
      expect(opener).toHaveFocus();
      expect(panels.show).not.toHaveBeenCalled();
    } finally {
      trap.destroy();
    }
  });
});

describe("エクスプローラーの復元", () => {
  it.each([
    ["/notes", openFolder],
    ["/notes.zip", openArchive],
  ] as const)(
    "%s の復元は現在の表示設定を維持し、明示的に開くときだけパネルを表示する",
    async (path, open) => {
      sessionRestorePromptStore.beginRestore();
      try {
        expect(await open(path)).toBe(true);
        expect(explorerStore.rootPath).toBe(path);
        expect(panels.show).not.toHaveBeenCalled();
      } finally {
        sessionRestorePromptStore.endRestore();
      }
      expect(await open(path)).toBe(true);
      expect(panels.show).toHaveBeenCalledWith("explorer");
    }
  );
});
