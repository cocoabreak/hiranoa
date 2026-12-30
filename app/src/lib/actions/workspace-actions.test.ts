import { beforeEach, describe, expect, it, vi } from "vitest";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { contentStore } from "$lib/stores/content.svelte";
import { historyStore, documentIdentity } from "$lib/stores/history.svelte";
import { historyCandidate } from "./history-actions";
import { searchStore } from "$lib/stores/search.svelte";
import { sessionUiStateStore } from "$lib/stores/session-ui-state.svelte";
import {
  readingPositionStore as positions,
  type ReadingView,
} from "$lib/stores/reading-position.svelte";
import {
  captureOpenTarget,
  captureOtherTarget,
  copyTabToOther,
  splitView,
  moveTabToOther,
  unsplitView,
} from "./workspace-actions";
import { openSourceMarkdown } from "./file-actions";
import { invoke } from "@tauri-apps/api/core";
import type { DocumentSourceInfo } from "$lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("$lib/recent-store", () => ({ saveRecent: vi.fn() }));

const source: DocumentSourceInfo = {
  id: "notes",
  kind: "native",
  nativePath: "D:/notes",
  label: "notes",
  capabilities: {
    watch: "entries",
    externalEditor: true,
    respectGitignore: true,
    fullTextSearch: true,
    wikiLinks: true,
  },
};
const document = { sourceId: source.id, path: "a.md" };
function add(id: string, path = "notes:a.md") {
  tabStore.addOrActivate({ id, path, title: path, source, document });
}

beforeEach(async () => {
  for (const tab of [...tabStore.allTabs]) {
    if (tab.pinned) tabStore.togglePin(tab.id);
    await tabStore.closeAndUnwatch(tab.id);
  }
  tabStore.clearRecentlyClosed();
  workspaceStore.reset();
  positions.clear();
  sessionUiStateStore.clear();
  searchStore.restoreSessionState(null);
  vi.clearAllMocks();
  vi.mocked(invoke).mockResolvedValue({
    raw: "# A",
    byteSize: 3,
    requiresConfirmation: false,
    safeOutline: [],
    safeOutlineTruncated: false,
  });
});

describe("split workspace", () => {
  function attachView(previous: number, pane = workspaceStore.activePaneId) {
    const tabId = tabStore.forPane(pane).activeTabId!;
    const tab = tabStore.forPane(pane).tabs.find((t) => t.id === tabId)!;
    const history = historyStore.forPane(pane);
    history.record(tab);
    const view: ReadingView = {
      tabId,
      documentId: documentIdentity(tab),
      revision: 1,
      mode: "rendered",
      current: () => true,
      documentFocus: { remember: vi.fn(), preferred: vi.fn(), focus: vi.fn(), resume: vi.fn() },
      blocks: { identify: vi.fn(), find: vi.fn() },
      presented: true,
      startSearch: vi.fn(),
      scrollToMatch: vi.fn(),
      stopSearchMove: vi.fn(),
      trackAnchor: vi.fn(),
      retainSearchBlock: vi.fn(),
      finishSearch: vi.fn(),
      navigate: () => true,
      leave: vi.fn(),
      capture: vi.fn(() => ({ top: 500, heading: "current" })),
      jump: () => {
        history.jump(
          tab,
          { revision: 1, position: { top: previous, heading: "before" } },
          { revision: 1, position: { top: 500, heading: "current" } }
        );
        return true;
      },
      restore: vi.fn(),
      reflow: vi.fn(),
      interrupt: vi.fn(),
    };
    const queued = positions.attach(pane, view);
    return {
      view,
      queued,
      jump: () => positions.jump(pane, globalThis.document.createElement("h2")),
    };
  }

  it("複製の直前だけ検索を確定し、再分割の失敗や別タブ合流では区切らない", () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const { view } = attachView(10);
    splitView();
    expect(view.finishSearch).toHaveBeenCalledOnce();
    expect(view.leave).toHaveBeenCalledOnce();
    const right = workspaceStore.activePaneId;
    tabStore.addOrActivate({ id: "other", path: "b.md", title: "b" });
    workspaceStore.activate(left);
    const start = { revision: 1, position: { top: 50, heading: "a" } };
    historyStore.startSearch(tabStore.tabs[0], start);
    historyStore.previewSearch(true, { top: 500, away: true, closedTop: 500, closedAway: true });
    splitView();
    expect(workspaceStore.otherPane(left)).toBe(right);
    unsplitView();
    expect(tabStore.tabs.map((t) => t.id)).toEqual(["left", "other"]);
    expect(tabStore.activeTabId).toBe("left");
    expect(view.finishSearch).toHaveBeenCalledOnce();
    expect(view.leave).toHaveBeenCalledTimes(2);
    expect(historyStore.search?.origin).toBe(start);
    expect(historyCandidate(-1)?.location).toEqual(start);
  });

  it("反対側で開く際は元の検索を保持し、新規ペインに履歴や検索を渡さない", () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const { view } = attachView(5);
    const start = { revision: 1, position: { top: 50, heading: "a" } };
    historyStore.startSearch(tabStore.tabs[0], start);
    historyStore.previewSearch(true, { top: 500, away: true, closedTop: 500, closedAway: true });
    const target = captureOtherTarget();
    const other = target.commit()!;
    expect(view.finishSearch).not.toHaveBeenCalled();
    expect(view.leave).toHaveBeenCalledOnce();
    expect(historyStore.forPane(other).entries).toEqual([]);
    expect(historyStore.forPane(other).search).toBeUndefined();
    expect(historyStore.forPane(left).search?.origin).toBe(start);
  });

  it("分割時は現在位置と戻り先を別々に複製し、既存表示の選択と合流では操作側を残す", () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const a = attachView(180);
    a.jump();
    splitView();
    const right = workspaceStore.activePaneId;
    const b = attachView(210);
    expect(b.queued).toEqual({ top: 500, heading: "current" });
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(180);
    b.jump();
    copyTabToOther(left, "left");
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(210);
    splitView();
    expect(b.view.capture).not.toHaveBeenCalled();
    unsplitView();
    expect(b.view.capture).toHaveBeenCalledOnce();
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(210);
    expect(historyCandidate(-1, left)?.location).toBeUndefined();
    positions.attach(left, a.view);
    expect(historyCandidate(-1, left)?.location).toBeUndefined();
  });

  it("同一文書を移動して重複をまとめても移動先の履歴を残し、消滅側の記録を解放する", () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const a = attachView(105);
    a.jump();
    splitView();
    const right = workspaceStore.activePaneId;
    attachView(230).jump();
    moveTabToOther(left, "left");
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(230);
    positions.attach(left, a.view);
    expect(historyCandidate(-1, left)?.location).toBeUndefined();
  });

  it("反対側に別文書を開くときは元の側だけを補正し、合流では操作側の履歴だけを残す", async () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const a = attachView(160);
    a.jump();
    const target = captureOtherTarget();
    expect(a.view.restore).not.toHaveBeenCalled();
    await openSourceMarkdown({ sourceId: source.id, path: "b.md" }, source, undefined, target);
    const right = workspaceStore.activePaneId;
    expect(right).not.toBe(left);
    expect(a.view.restore).toHaveBeenCalledOnce();
    const b = attachView(330);
    expect(b.queued).toBeUndefined();
    expect(historyCandidate(-1, right)?.location).toBeUndefined();
    b.jump();
    unsplitView();
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(330);
    tabStore.setActive("left");
    attachView(0);
    expect(historyCandidate(-1, right)?.entry.title).toBe("b.md");
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(500);
    expect(historyStore.entries.some((e) => e.positions.rendered?.position.top === 160)).toBe(
      false
    );
  });

  it("ピン留めのままでは破棄せず、最後のタブを閉じた場合だけ残存側を補正する", async () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const a = attachView(200);
    a.jump();
    splitView();
    const right = workspaceStore.activePaneId;
    const { view } = attachView(240);
    tabStore.togglePin(view.tabId);
    await tabStore.closeAndUnwatch(view.tabId);
    expect(historyCandidate(-1, right)?.location?.position.top).toBe(200);
    expect(a.view.restore).toHaveBeenCalledOnce();
    tabStore.togglePin(view.tabId);
    await tabStore.closeAndUnwatch(view.tabId);
    expect(a.view.restore).toHaveBeenCalledTimes(2);
    expect(historyCandidate(-1, left)?.location?.position.top).toBe(200);
    positions.attach(right, view);
    expect(historyCandidate(-1, right)?.location).toBeUndefined();
  });

  it("同じ本文を共有してモードと位置を複製し、検索は新しく始める", () => {
    add("left");
    tabStore.updateTab("left", { viewMode: "source" });
    contentStore.set("notes:a.md", { raw: "# A", safeOutline: [], safeOutlineTruncated: false });
    searchStore.setQuery("left query");
    sessionUiStateStore.restoreScrollPositions("left", { source: 300 });
    const left = workspaceStore.activePaneId;
    splitView();
    expect(workspaceStore.paneIds).toHaveLength(2);
    expect(tabStore.tabs[0].viewMode).toBe("source");
    expect(sessionUiStateStore.snapshot(tabStore.tabs[0].id)).toEqual({ source: 300 });
    expect(searchStore.query).toBe("");
    searchStore.setQuery("right query");
    expect(searchStore.forPane(left).query).toBe("left query");
    expect(tabStore.allTabs).toHaveLength(2);
  });

  it("分割解除は操作中の表示を残し、重複タブのpinだけ統合する", () => {
    add("left");
    tabStore.togglePin("left");
    splitView();
    const rightId = tabStore.activeTabId!;
    tabStore.updateTab(rightId, { viewMode: "source" });
    tabStore.togglePin(rightId);
    sessionUiStateStore.restoreScrollPositions(rightId, { source: 720 });
    unsplitView();
    expect(workspaceStore.paneIds).toHaveLength(1);
    expect(tabStore.tabs).toHaveLength(1);
    expect(tabStore.tabs[0]).toMatchObject({ id: rightId, viewMode: "source", pinned: true });
    expect(sessionUiStateStore.snapshot(rightId)).toEqual({ source: 720 });
  });

  it("タブ移動は既存の表示へモードと位置を引き継ぎ、本文を解放しない", () => {
    add("left");
    contentStore.set("notes:a.md", { raw: "shared", safeOutline: [], safeOutlineTruncated: false });
    const left = workspaceStore.activePaneId;
    splitView();
    tabStore.forPane(left).updateTab("left", { viewMode: "source" });
    sessionUiStateStore.restoreScrollPositions("left", { source: 220 });
    moveTabToOther(left, "left");
    expect(workspaceStore.paneIds).toHaveLength(1);
    expect(tabStore.tabs[0].viewMode).toBe("source");
    expect(sessionUiStateStore.snapshot(tabStore.tabs[0].id)).toEqual({ source: 220 });
    expect(contentStore.get("notes:a.md")?.raw).toBe("shared");
  });

  it("片側を閉じても本文・監視を残し、閉じた履歴はペイン破棄後も残る", async () => {
    add("left");
    contentStore.set("notes:a.md", { raw: "shared", safeOutline: [], safeOutlineTruncated: false });
    splitView();
    await tabStore.closeAndUnwatch(tabStore.activeTabId!);
    expect(contentStore.get("notes:a.md")?.raw).toBe("shared");
    expect(invoke).not.toHaveBeenCalledWith("unwatch_path", expect.anything());
    expect(tabStore.canReopenClosedTab).toBe(true);
    await tabStore.closeAndUnwatch("left");
    expect(contentStore.get("notes:a.md")).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith("unwatch_path", { path: "D:/notes/a.md" });
  });

  it("読込要求は対象ペインを固定し、新しい要求と破棄されたペインを検出する", () => {
    add("left");
    const left = workspaceStore.activePaneId;
    const old = captureOpenTarget(left);
    splitView();
    expect(old.valid()).toBe(true);
    captureOpenTarget(left);
    expect(old.valid()).toBe(false);
    const right = captureOpenTarget();
    workspaceStore.removePane(workspaceStore.activePaneId);
    expect(right.valid()).toBe(false);
  });

  it("読込が失敗または競合したときは空の反対側ペインを作らない", async () => {
    add("left");
    const { view } = attachView(300);
    const target = captureOtherTarget();
    vi.mocked(invoke).mockRejectedValueOnce(new Error("missing"));
    await expect(openSourceMarkdown(document, source, undefined, target)).rejects.toThrow();
    expect(view.capture).not.toHaveBeenCalled();
    expect(workspaceStore.paneIds).toHaveLength(1);
    const stale = captureOtherTarget();
    splitView();
    expect(stale.commit()).toBeUndefined();
    expect(workspaceStore.paneIds).toHaveLength(2);
  });

  it("開き直したネイティブ文書は同じタブで新しいソースと本文を参照する", async () => {
    add("existing");
    contentStore.set("notes:a.md", { raw: "# Old", safeOutline: [], safeOutlineTruncated: false });
    const reopenedSource = { ...source, id: "reopened", nativePath: "d:/NOTES" };
    const reopened = { ...document, sourceId: reopenedSource.id };

    expect(await openSourceMarkdown(reopened, reopenedSource)).toBe(true);
    expect(tabStore.tabs).toHaveLength(1);
    expect(tabStore.tabs[0]).toMatchObject({
      id: "existing",
      path: "reopened:a.md",
      document: reopened,
      source: reopenedSource,
    });
    expect(contentStore.get("reopened:a.md")?.raw).toBe("# A");
    expect(contentStore.get("notes:a.md")).toBeUndefined();
  });

  it("読込中に操作対象を変えても開始時のペインへだけ結果を適用する", async () => {
    add("left");
    const left = workspaceStore.activePaneId;
    splitView();
    const right = workspaceStore.activePaneId;
    workspaceStore.activate(left);
    let finish!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation((command) =>
      command === "read_source_markdown"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(undefined)
    );
    const pending = openSourceMarkdown({ sourceId: source.id, path: "b.md" }, source);
    workspaceStore.activate(right);
    finish({
      raw: "# B",
      byteSize: 3,
      requiresConfirmation: false,
      safeOutline: [],
      safeOutlineTruncated: false,
    });
    expect(await pending).toBe(true);
    expect(tabStore.forPane(left).tabs).toHaveLength(2);
    expect(tabStore.forPane(right).tabs).toHaveLength(1);
    expect(workspaceStore.activePaneId).toBe(right);
  });

  it("読み込み待ちのペインが消えたら他方へ結果を流さない", async () => {
    add("left");
    splitView();
    let finish!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation((command) =>
      command === "read_source_markdown"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(undefined)
    );
    const pending = openSourceMarkdown({ sourceId: source.id, path: "b.md" }, source);
    workspaceStore.removePane(workspaceStore.activePaneId);
    finish({
      raw: "# B",
      byteSize: 3,
      requiresConfirmation: false,
      safeOutline: [],
      safeOutlineTruncated: false,
    });
    expect(await pending).toBe(false);
    expect(tabStore.allTabs).toHaveLength(1);
  });
});

describe("copy to existing pane", () => {
  it("既存表示の位置を維持してピン留めだけを統合する", () => {
    add("left");
    const left = workspaceStore.activePaneId;
    splitView();
    const right = workspaceStore.activePaneId;
    const rightId = tabStore.activeTabId!;
    sessionUiStateStore.restoreScrollPositions(rightId, { rendered: 123 });
    tabStore.forPane(left).togglePin("left");
    copyTabToOther(left, "left");
    expect(tabStore.forPane(right).tabs).toHaveLength(1);
    expect(tabStore.forPane(right).tabs[0].pinned).toBe(true);
    expect(sessionUiStateStore.snapshot(rightId)).toEqual({ rendered: 123 });
  });
});
