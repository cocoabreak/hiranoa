import { beforeEach, describe, expect, it, vi } from "vitest";
import { navigateHistory, historyCandidate, navigationFor } from "./history-actions";
import { openMarkdownFile, openSourceMarkdown } from "./file-actions";
import { authorizeArchivePath } from "./security";
import { documentKey, registerZipSource, rememberDocument } from "$lib/document-sources";
import { historyStore } from "$lib/stores/history.svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import type { DocumentSourceInfo, Tab } from "$lib/types";

vi.mock("$lib/actions/file-actions", () => ({
  openMarkdownFile: vi.fn(),
  openSourceMarkdown: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./security", () => ({ authorizeArchivePath: vi.fn() }));
vi.mock("$lib/document-sources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/document-sources")>()),
  registerZipSource: vi.fn(),
}));

const archive: DocumentSourceInfo = {
  id: "source-old",
  kind: "zip",
  label: "notes.zip",
  nativePath: "C:/archives/notes.zip",
  capabilities: {
    watch: "container",
    externalEditor: false,
    respectGitignore: false,
    fullTextSearch: true,
    wikiLinks: true,
  },
};
function file(path: string): Tab {
  return { id: path, title: path, path };
}
function visit(tab: Tab, close = false) {
  tabStore.addOrActivate(tab);
  historyStore.record(tab);
  if (close) tabStore.close(tab.id);
}
function display() {
  const tab = tabStore.tabs.find((t) => t.id === tabStore.activeTabId)!;
  historyStore.record(tab);
  const arrival = historyStore.arrival(tab);
  if (arrival) historyStore.confirm(arrival.travel);
  return tab;
}
function zip(source = archive): Tab {
  const document = { sourceId: source.id, path: "README.md" };
  rememberDocument(document, source);
  return { id: source.id, title: document.path, path: documentKey(document), document, source };
}
function closedZip() {
  visit(file("previous.md"));
  visit(zip(), true);
  visit(file("current.md"));
  vi.mocked(openSourceMarkdown).mockRejectedValueOnce(
    new Error("ファイルを開けませんでした", { cause: "ドキュメントソースが見つかりません" })
  );
}
beforeEach(() => {
  workspaceStore.reset();
  vi.clearAllMocks();
  vi.mocked(authorizeArchivePath).mockResolvedValue(true);
  vi.mocked(registerZipSource).mockResolvedValue({ ...archive, id: "source-new" });
});

describe("navigateHistory", () => {
  it("再描画中の検索を一度だけ閉じて起点へ戻り、さらに戻る際の ZIP 再認可も省略しない", async () => {
    closedZip();
    const current = file("current.md");
    const navigation = navigationFor(workspaceStore.activePaneId);
    searchStore.openSearch();
    searchStore.setQuery("word");
    historyStore.startSearch(current, {
      revision: 0,
      heading: "検索前",
      position: { top: 60, heading: "before" },
    });
    historyStore.previewSearch(true, { top: 710, away: true, closedTop: 710, closedAway: true });
    historyStore.update(current, {
      revision: 0,
      heading: "検索先",
      position: { top: 710, heading: "after" },
    });
    expect(navigation.label(-1)).toBe("検索前");
    await navigateHistory(1);
    expect(searchStore.open).toBe(true);
    expect(historyStore.entries).toHaveLength(3);
    await navigateHistory(-1);
    expect(searchStore.open).toBe(false);
    expect(searchStore.query).toBe("word");
    expect(display().id).toBe(current.id);
    expect(historyStore.current.positions.rendered?.position.top).toBe(60);
    expect(navigation.label(1)).toBe("検索先");
    expect(authorizeArchivePath).not.toHaveBeenCalled();
    vi.mocked(authorizeArchivePath).mockResolvedValue(false);
    await navigateHistory(-1);
    expect(authorizeArchivePath).toHaveBeenCalledOnce();
    expect(tabStore.activeTabId).toBe(current.id);
    expect(historyStore.current.positions.rendered?.position.top).toBe(60);
    expect(historyStore.entries).toHaveLength(4);
    expect(navigation.label(1)).toBe("検索先");
  });

  it("解除済みZIPソースを再登録し、現在の履歴キーを新しいSource IDへ更新する", async () => {
    closedZip();
    vi.mocked(openSourceMarkdown).mockImplementationOnce(async (_, source, _confirm, target) => {
      if (!target?.commit()) return false;
      tabStore.addOrActivate(zip(source));
      return true;
    });
    await navigateHistory(-1);
    expect(authorizeArchivePath).toHaveBeenCalledWith(archive.nativePath);
    expect(registerZipSource).toHaveBeenCalledWith(archive.nativePath);
    expect(openSourceMarkdown).toHaveBeenLastCalledWith(
      { sourceId: "source-new", path: "README.md" },
      expect.objectContaining({ id: "source-new" }),
      undefined,
      expect.objectContaining({ paneId: workspaceStore.activePaneId, valid: expect.any(Function) })
    );
    expect(historyStore.current.title).toBe("current.md");
    const restored = display();
    expect(historyStore.current.path).toBe("source-new:README.md");
    expect(historyStore.entries).toHaveLength(3);
    await navigateHistory(1);
    expect(display().title).toBe("current.md");
    await navigateHistory(-1);
    expect(display().id).toBe(restored.id);
    expect(openSourceMarkdown).toHaveBeenCalledTimes(2);
  });

  it("ZIP の再認可を拒否したら履歴に残して停止し、次候補に進まない", async () => {
    closedZip();
    vi.mocked(authorizeArchivePath).mockResolvedValue(false);
    await navigateHistory(-1);
    expect(registerZipSource).not.toHaveBeenCalled();
    expect(tabStore.activeTabId).toBe("current.md");
    expect(historyStore.request).toBeUndefined();
    expect(historyCandidate(-1)?.entry.title).toBe("README.md");
    expect(historyStore.entries).toHaveLength(3);
  });
  it("別のパスへ再登録された ZIP は読まない", async () => {
    closedZip();
    vi.mocked(registerZipSource).mockResolvedValue({
      ...archive,
      id: "other",
      nativePath: "D:/other/notes.zip",
    });
    await navigateHistory(-1);
    expect(openSourceMarkdown).toHaveBeenCalledOnce();
    expect(historyStore.index).toBe(2);
    expect(historyStore.request).toBeUndefined();
  });
  it("削除済みの訪問だけを除去して同じ方向を探索する", async () => {
    visit(file("a"));
    visit(file("b"), true);
    visit(file("c"));
    vi.mocked(openMarkdownFile).mockRejectedValueOnce(new Error("ファイルを指定してください"));
    await navigateHistory(-1);
    expect(display().title).toBe("a");
    expect(historyStore.entries.map((v) => v.title)).toEqual(["a", "c"]);
    await navigateHistory(1);
    expect(display().title).toBe("c");
  });
  it.each(["native", "zip"])(
    "タブ選択後の監視エラーで訪問を削除・再認可せず、本文の描画を待つ（%s）",
    async (kind) => {
      const b = kind === "zip" ? zip() : file("b");
      visit(file("a"));
      visit(b, true);
      visit(file("c"));
      if (kind === "zip") {
        vi.mocked(openSourceMarkdown).mockImplementationOnce(async (_, __, ___, target) => {
          if (!target?.commit()) return false;
          tabStore.addOrActivate(b);
          throw new Error("ドキュメントソースが見つかりません");
        });
      } else {
        vi.mocked(openMarkdownFile).mockImplementationOnce(async (_, target) => {
          if (!target?.commit()) return false;
          tabStore.addOrActivate(b);
          throw new Error("watch failed (os error 2)");
        });
      }
      await navigateHistory(-1);
      expect(authorizeArchivePath).not.toHaveBeenCalled();
      expect(historyStore.entries).toHaveLength(3);
      expect(historyStore.current.path).toBe("c");
      expect(historyStore.request?.to).toBe(historyStore.entries[1].id);
      expect(display().id).toBe(b.id);
      expect(historyStore.index).toBe(1);
      expect(historyCandidate(1)?.entry.path).toBe("c");
    }
  );

  it("削除済み ZIP 項目は再認可せず飛ばす", async () => {
    visit(file("a"));
    visit(zip(), true);
    visit(file("c"));
    vi.mocked(openSourceMarkdown).mockRejectedValueOnce(
      new Error("開けません", { cause: "ZIP内のファイルが見つかりません" })
    );
    await navigateHistory(-1);
    expect(display().title).toBe("a");
    expect(authorizeArchivePath).not.toHaveBeenCalled();
    expect(historyStore.entries).toHaveLength(2);
  });
  it.each(["cancel", "transient"])(
    "キャンセル・上限・一時エラーを削除と扱わない %s",
    async (kind) => {
      visit(file("a"), true);
      visit(file("b"));
      if (kind === "cancel") vi.mocked(openMarkdownFile).mockResolvedValueOnce(false);
      else vi.mocked(openMarkdownFile).mockRejectedValueOnce(new Error("アクセス拒否"));
      await navigateHistory(-1);
      expect(historyStore.request).toBeUndefined();
      expect(historyStore.current.title).toBe("b");
      expect(historyCandidate(-1)?.entry.title).toBe("a");
    }
  );
  it("候補のない方向は別の読込要求を無効にしない", async () => {
    visit(file("a"));
    const pending = workspaceStore.beginRequest();
    await navigateHistory(-1);
    expect(pending.valid()).toBe(true);
    expect(historyStore.request).toBeUndefined();
  });
  it.each(["切り替え", "破棄"])(
    "ペインの %s 後に、読み込み中の履歴から遅れてタブを追加しない",
    async (operation) => {
      visit(file("before"), true);
      visit(file("here"));
      const original = workspaceStore.activePaneId;
      const other = workspaceStore.addPane()!;
      const ready = Promise.withResolvers<void>();
      const paused = Promise.withResolvers<void>();
      vi.mocked(openMarkdownFile).mockImplementationOnce(async (_path, target) => {
        ready.resolve();
        await paused.promise;
        expect(target?.commit()).toBeUndefined();
        return false;
      });
      const pending = navigateHistory(-1);
      await ready.promise;
      if (operation === "切り替え") {
        workspaceStore.activate(other);
        workspaceStore.activate(original);
      } else workspaceStore.removePane(original);
      paused.resolve();
      await pending;
      expect(tabStore.activeTabId).toBe(operation === "切り替え" ? "here" : null);
      expect(historyStore.forPane(other).entries).toHaveLength(0);
    }
  );

  it.each([-1, 1] as const)(
    "仮表示中に閉じた起点を再選択後、描画に失敗しても同方向で再試行できる（%i）",
    async (direction) => {
      const a = file("a"),
        b = file("b"),
        c = file("c");
      const toDiagram = direction === 1 ? -1 : 1;
      visit(direction === 1 ? a : c);
      visit(b);
      visit(direction === 1 ? c : a);
      await navigateHistory(-1);
      expect(display().id).toBe(b.id);
      await navigateHistory(toDiagram);
      historyStore.record(a);
      tabStore.close(b.id);
      vi.mocked(openMarkdownFile).mockImplementationOnce(async (_, target) => {
        if (!target?.commit()) return false;
        tabStore.addOrActivate(b);
        return true;
      });
      await navigateHistory(direction);
      expect(tabStore.activeTabId).toBe("b");
      historyStore.record(b);
      historyStore.fail(historyStore.request!);
      expect(historyStore.request?.documentId).toBe("b");
      expect(historyCandidate(direction)?.entry.path).toBe("b");
      expect(historyCandidate(toDiagram)?.entry.path).toBe("a");
      await navigateHistory(direction);
      expect(display().id).toBe("b");
      expect(historyStore.index).toBe(1);
      expect(historyCandidate(direction)?.entry.path).toBe("c");
      expect(openMarkdownFile).toHaveBeenCalledOnce();
    }
  );

  it.each(["削除", "拒否", "キャンセル", "手動移動"])(
    "図の仮表示中に閉じた起点を開き直せない場合の履歴を保つ（%s）",
    async (outcome) => {
      const a = file("a"),
        b = file("b"),
        c = file("c");
      visit(a);
      historyStore.update(a, { revision: 1, position: { top: 720, heading: "diagram" } });
      visit(b);
      visit(c);
      await navigateHistory(-1);
      expect(display().id).toBe(b.id);
      await navigateHistory(-1);
      historyStore.record(a);
      tabStore.close(b.id);
      historyStore.record(a);
      const gate = Promise.withResolvers<void>();
      vi.mocked(openMarkdownFile).mockImplementationOnce(async (_, target) => {
        await gate.promise;
        if (outcome === "削除") throw new Error("ファイルを指定してください");
        if (outcome === "拒否") throw new Error("アクセス拒否");
        if (outcome === "手動移動") expect(target?.valid()).toBe(false);
        return false;
      });
      const reverse = navigateHistory(1);
      await vi.waitFor(() => expect(openMarkdownFile).toHaveBeenCalledOnce());
      if (outcome === "手動移動") historyStore.interrupt(a);
      gate.resolve();
      await reverse;
      if (outcome === "削除") {
        expect(historyStore.current?.path).toBe("a");
        expect(display().id).toBe(c.id);
        expect(historyCandidate(-1)?.location?.position.top).toBe(720);
        expect(historyStore.entries.map((e) => e.title)).toEqual(["a", "c"]);
        return;
      }
      historyStore.record(a);
      expect(historyStore.entries.map((e) => e.title)).toEqual(["a", "b", "c"]);
      expect(historyStore.index).toBe(outcome === "手動移動" ? 0 : 1);
      if (outcome !== "手動移動") {
        expect(historyCandidate(-1)?.location?.position.top).toBe(720);
        expect(historyStore.request?.retry).toBe(true);
      }
      expect(historyCandidate(1)?.entry.path).toBe("b");
      vi.mocked(openMarkdownFile).mockImplementationOnce(async (_, target) => {
        if (!target?.commit()) return false;
        tabStore.addOrActivate(b);
        return true;
      });
      await navigateHistory(1);
      expect(display().id).toBe(b.id);
      expect(historyStore.index).toBe(1);
      expect(historyCandidate(1)?.entry.path).toBe("c");
    }
  );

  it("連打による二重オープンを避け、途中で選んだタブを優先する", async () => {
    visit(file("x"));
    visit(file("a"), true);
    visit(file("b"));
    const gate = Promise.withResolvers<void>();
    vi.mocked(openMarkdownFile).mockImplementationOnce(async (_path, target) => {
      await gate.promise;
      expect(target?.valid()).toBe(false);
      return false;
    });
    const first = navigateHistory(-1);
    await vi.waitFor(() => expect(openMarkdownFile).toHaveBeenCalledOnce());
    await navigateHistory(-1);
    expect(openMarkdownFile).toHaveBeenCalledOnce();
    tabStore.setActive("x");
    display();
    gate.resolve();
    await first;
    expect(tabStore.activeTabId).toBe("x");
    expect(historyStore.entries.map((e) => e.title)).toEqual(["x", "a", "b", "x"]);
  });
});
