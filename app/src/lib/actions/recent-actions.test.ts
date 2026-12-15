import { beforeEach, describe, expect, it, vi } from "vitest";
import { openArchive, openFolder } from "./dialog-actions";
import { authorizePath } from "./security";
import { openMarkdownFile } from "./file-actions";
import { openRecent, removeRecent } from "./recent-actions";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { recentStore } from "$lib/stores/recent.svelte";
import { saveRecent } from "$lib/recent-store";

vi.mock("./dialog-actions", () => ({ openArchive: vi.fn(), openFolder: vi.fn() }));
vi.mock("./file-actions", () => ({ openMarkdownFile: vi.fn() }));
vi.mock("./security", () => ({ authorizePath: vi.fn() }));
vi.mock("$lib/recent-store", () => ({ saveRecent: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  sessionRestorePromptStore.show();
});

describe("履歴から開く", () => {
  it("セッション復元中は履歴から新しい読み込みを始めない", async () => {
    sessionRestorePromptStore.beginRestore();
    try {
      for (const kind of ["files", "folders", "archives"] as const) {
        expect(await openRecent(kind, "/notes")).toBe(false);
      }
      expect(authorizePath).not.toHaveBeenCalled();
      expect(openFolder).not.toHaveBeenCalled();
      expect(openArchive).not.toHaveBeenCalled();
    } finally {
      sessionRestorePromptStore.endRestore();
    }
  });
  it("アクセスを許可されなかったパスは開かず、復元の選択も残す", async () => {
    vi.mocked(authorizePath).mockResolvedValueOnce(false);
    expect(await openRecent("files", "/notes/a.md")).toBe(false);
    expect(authorizePath).toHaveBeenCalledWith("/notes/a.md");
    expect(openMarkdownFile).not.toHaveBeenCalled();
    expect(sessionRestorePromptStore.visible).toBe(true);
  });
  it("ファイルが開いたときだけ復元プロンプトを閉じる", async () => {
    vi.mocked(authorizePath).mockResolvedValue(true);
    vi.mocked(openMarkdownFile).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await openRecent("files", "/notes/a.md")).toBe(false);
    expect(sessionRestorePromptStore.visible).toBe(true);
    expect(await openRecent("files", "/notes/a.md")).toBe(true);
    expect(sessionRestorePromptStore.visible).toBe(false);
  });
  it("フォルダーとZIPの再登録を既存の許可付き処理に委ねる", async () => {
    vi.mocked(openFolder).mockResolvedValueOnce(true);
    vi.mocked(openArchive).mockResolvedValueOnce(true);
    await openRecent("folders", "/notes");
    await openRecent("archives", "/backup.zip");
    expect(openFolder).toHaveBeenCalledWith("/notes");
    expect(openArchive).toHaveBeenCalledWith("/backup.zip");
    expect(openMarkdownFile).not.toHaveBeenCalled();
  });
  it("選んだ種類の項目だけ削除して履歴を保存する", () => {
    recentStore.addFolder("/notes");
    recentStore.addFile("/notes/a.md");
    recentStore.addArchive("/backup.zip");
    removeRecent("archives", "/backup.zip");
    expect(recentStore.archives).toHaveLength(0);
    expect(recentStore.files).toHaveLength(1);
    expect(recentStore.folders).toHaveLength(1);
    expect(saveRecent).toHaveBeenCalledOnce();
  });
});
