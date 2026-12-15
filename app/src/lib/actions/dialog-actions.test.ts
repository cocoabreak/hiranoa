import { beforeEach, describe, expect, it, vi } from "vitest";
import { panels } from "./panels.svelte";
import { openArchive, openFolder } from "./dialog-actions";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { explorerStore } from "$lib/stores/explorer.svelte";

vi.mock("./panels.svelte", () => ({ panels: { show: vi.fn() } }));
vi.mock("./security", () => ({
  authorizeFolderPath: async () => true,
  authorizeArchivePath: async () => true,
}));
vi.mock("./explorer-actions", () => ({ syncDirWatches: async () => {} }));
vi.mock("./file-actions", () => ({ openMarkdownFile: vi.fn() }));
vi.mock("$lib/recent-store", () => ({ saveRecent: vi.fn() }));
vi.mock("$lib/document-sources", () => ({
  rootDocument: () => ({ path: "", sourceId: "test" }),
  registerNativeSource: async (path: string) => ({ id: "test", kind: "native", nativePath: path }),
  listSourceEntries: async () => [],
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
