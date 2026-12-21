import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import {
  MAX_RESTORED_DIRECTORY_ENTRIES,
  MAX_RESTORED_EXPANDED_DIRS,
  refreshDirectory,
  reloadFolderTree,
  restoreExpandedDirectories,
  sanitizeExpandedDirectories,
  syncDirWatches,
  toggleDirectory,
} from "./explorer-actions";
import { explorerStore } from "$lib/stores/explorer.svelte";
import * as documentSources from "$lib/document-sources";
import type { DocumentSourceInfo, FileEntry } from "$lib/types";

const source: DocumentSourceInfo = {
  id: "source",
  kind: "native",
  label: "notes",
  nativePath: "D:/notes",
  capabilities: {
    watch: "none",
    externalEditor: true,
    respectGitignore: true,
    fullTextSearch: true,
    wikiLinks: true,
  },
};
const watchableSource: DocumentSourceInfo = {
  ...source,
  capabilities: { ...source.capabilities, watch: "entries" },
};
const mockedInvoke = vi.mocked(invoke);

function dir(path: string): FileEntry {
  return {
    name: path.split("/").at(-1) ?? path,
    path,
    document: { sourceId: source.id, path },
    isDir: true,
    isHidden: false,
  };
}

describe("sanitizeExpandedDirectories", () => {
  it("文字列だけを重複排除する", () => {
    expect(sanitizeExpandedDirectories(["a", 1, "a", null, "b"])).toEqual(["a", "b"]);
  });

  it("復元件数を上限内に制限する", () => {
    const paths = Array.from(
      { length: MAX_RESTORED_EXPANDED_DIRS + 10 },
      (_, index) => `dir-${index}`
    );
    expect(sanitizeExpandedDirectories(paths)).toHaveLength(MAX_RESTORED_EXPANDED_DIRS);
  });

  it("配列以外は空として扱う", () => {
    expect(sanitizeExpandedDirectories("dir")).toEqual([]);
  });
});

describe("restoreExpandedDirectories", () => {
  beforeEach(() => {
    explorerStore.clear();
    explorerStore.setRoot("D:/notes", [dir("a")], source);
    vi.restoreAllMocks();
    mockedInvoke.mockResolvedValue(undefined);
  });

  it("保存順に依存せず親から子を読み込んで展開する", async () => {
    vi.spyOn(documentSources, "listSourceEntries").mockImplementation(async (document) =>
      document.path === "a" ? [dir("a/b")] : []
    );

    await restoreExpandedDirectories(["a/b", "a"]);

    expect(explorerStore.expandedDirs).toEqual(new Set(["a", "a/b"]));
    expect(documentSources.listSourceEntries).toHaveBeenCalledTimes(2);
  });

  it("欠損パスと読み込み失敗を展開せずにスキップする", async () => {
    vi.spyOn(documentSources, "listSourceEntries").mockRejectedValue(new Error("unreadable"));

    await restoreExpandedDirectories(["missing", "a"]);

    expect(explorerStore.expandedDirs).toEqual(new Set());
  });

  it("累積エントリ予算を超えるディレクトリ以降を復元しない", async () => {
    explorerStore.setRoot("D:/notes", [dir("a"), dir("b")], source);
    vi.spyOn(documentSources, "listSourceEntries").mockImplementation(async (document) => {
      if (document.path === "a") {
        return Array.from({ length: MAX_RESTORED_DIRECTORY_ENTRIES + 1 }, (_, index) => ({
          ...dir(`a/${index}`),
          isDir: false,
        }));
      }
      return [];
    });

    await restoreExpandedDirectories(["a", "b"]);

    expect(explorerStore.expandedDirs).toEqual(new Set());
    expect(documentSources.listSourceEntries).toHaveBeenCalledTimes(1);
  });
});

describe("ディレクトリの遅延読み込み", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockedInvoke.mockReset().mockResolvedValue(undefined);
    vi.spyOn(window, "alert").mockImplementation(() => {});
    explorerStore.setRoot("D:/notes", [dir("a")], watchableSource);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    "読み込み失敗で閉じ、次の展開で再試行する（取得済み %s）",
    async (cached) => {
      if (cached) explorerStore.setChildren("a", [dir("a/old")]);
      vi.spyOn(documentSources, "listSourceEntries")
        .mockRejectedValueOnce(new Error("unreadable"))
        .mockResolvedValueOnce([dir("a/new")]);

      await toggleDirectory(explorerStore.tree[0]);
      expect(window.alert).toHaveBeenCalledTimes(1);
      expect(explorerStore.expandedDirs.has("a")).toBe(false);
      expect(explorerStore.loadingDirs.has("a")).toBe(false);
      expect(mockedInvoke).toHaveBeenLastCalledWith("reconcile_directory_watches", {
        paths: ["D:/notes"],
      });
      await toggleDirectory(explorerStore.tree[0]);
      expect(explorerStore.expandedDirs.has("a")).toBe(true);
      expect(explorerStore.getEntry("a/new")).not.toBeNull();
      expect(explorerStore.getEntry("a/old")).toBeNull();
    }
  );

  it("親階層の再取得と開閉を挟んでも、残ったフォルダーの初回読み込みを共有する", async () => {
    const read = Promise.withResolvers<FileEntry[]>();
    const list = vi.spyOn(documentSources, "listSourceEntries").mockReturnValue(read.promise);
    const first = toggleDirectory(explorerStore.tree[0]);
    explorerStore.mergeLevel("D:/notes", [dir("a"), dir("b")]);
    await toggleDirectory(explorerStore.tree[0]);
    await toggleDirectory(explorerStore.tree[0]);
    expect(list).toHaveBeenCalledTimes(1);
    read.resolve([dir("a/b")]);
    await first;
    expect(explorerStore.getEntry("a/b")).not.toBeNull();
    expect(explorerStore.loadingDirs.size).toBe(0);
  });

  it("読み込み途中で折りたたんだ行は遅れたエラーで再展開・通知しない", async () => {
    const read = Promise.withResolvers<FileEntry[]>();
    vi.spyOn(documentSources, "listSourceEntries").mockReturnValue(read.promise);
    const first = toggleDirectory(explorerStore.tree[0]);
    await toggleDirectory(explorerStore.tree[0]);
    read.reject(new Error("unreadable"));
    await first;
    expect(window.alert).not.toHaveBeenCalled();
    expect(explorerStore.expandedDirs.size).toBe(0);
    expect(explorerStore.loadingDirs.size).toBe(0);
  });

  it("ソース更新時には読み込み途中の行を閉じ、古い応答を破棄する", async () => {
    const read = Promise.withResolvers<FileEntry[]>();
    vi.spyOn(documentSources, "listSourceEntries").mockReturnValue(read.promise);
    const first = toggleDirectory(explorerStore.tree[0]);
    explorerStore.updateSource({ ...watchableSource, generation: 2 });
    expect(explorerStore.expandedDirs.size).toBe(0);
    expect(explorerStore.loadingDirs.size).toBe(0);
    read.resolve([dir("a/old")]);
    await first;
    expect(explorerStore.getEntry("a/old")).toBeNull();
  });

  it.each(["削除と再追加", "ルートの変更"])(
    "%s 後に同名の行の読み込みへ干渉しない",
    async (change) => {
      const old = Promise.withResolvers<FileEntry[]>();
      const current = Promise.withResolvers<FileEntry[]>();
      vi.spyOn(documentSources, "listSourceEntries")
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise);
      const first = toggleDirectory(explorerStore.tree[0]);
      if (change === "削除と再追加") {
        explorerStore.mergeLevel("D:/notes", []);
        explorerStore.mergeLevel("D:/notes", [dir("a")]);
      } else {
        explorerStore.setRoot("D:/other", [dir("a")], { ...source, nativePath: "D:/other" });
      }
      const second = toggleDirectory(explorerStore.tree[0]);
      if (change === "削除と再追加") old.resolve([dir("a/old")]);
      else old.reject(new Error("old source"));
      await first;
      expect(window.alert).not.toHaveBeenCalled();
      expect(explorerStore.getEntry("a/old")).toBeNull();
      expect(explorerStore.loadingDirs.has("a")).toBe(true);
      expect(explorerStore.expandedDirs.has("a")).toBe(true);
      current.resolve([]);
      await second;
      expect(explorerStore.tree[0].children).toEqual([]);
      expect(explorerStore.loadingDirs.size).toBe(0);
    }
  );

  it("切り替え前の監視通知と再読み込みで新しいツリーを置き換えない", async () => {
    const read = Promise.withResolvers<FileEntry[]>();
    explorerStore.setChildren("a", []);
    vi.spyOn(documentSources, "listSourceEntries").mockReturnValue(read.promise);
    const refresh = refreshDirectory("D:/notes/a");
    const reload = reloadFolderTree();
    explorerStore.setRoot("D:/other", [{ ...dir("a"), children: [] }], {
      ...source,
      nativePath: "D:/other",
    });
    read.resolve([dir("a/old")]);
    await Promise.all([refresh, reload]);
    expect(explorerStore.tree[0].path).toBe("a");
    expect(explorerStore.tree[0].children).toEqual([]);
  });
});

describe("syncDirWatches", () => {
  beforeEach(async () => {
    explorerStore.clear();
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue(undefined);
    await syncDirWatches();
    mockedInvoke.mockClear();
  });

  it("表示中の監視集合をRustへ一括送信する", async () => {
    explorerStore.setRoot("D:/notes", [], watchableSource);

    await syncDirWatches();

    expect(mockedInvoke).toHaveBeenCalledWith("reconcile_directory_watches", {
      paths: ["D:/notes"],
    });
  });

  it("同期中に状態が変わっても最後の集合へ収束する", async () => {
    let releaseFirst: (() => void) | undefined;
    mockedInvoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => (releaseFirst = resolve))
    );
    explorerStore.setRoot("D:/notes", [], watchableSource);
    const first = syncDirWatches();
    await vi.waitFor(() => expect(mockedInvoke).toHaveBeenCalledTimes(1));

    explorerStore.clear();
    const latest = syncDirWatches();
    releaseFirst?.();
    await Promise.all([first, latest]);

    expect(mockedInvoke.mock.calls).toEqual([
      ["reconcile_directory_watches", { paths: ["D:/notes"] }],
      ["reconcile_directory_watches", { paths: [] }],
    ]);
  });
});
