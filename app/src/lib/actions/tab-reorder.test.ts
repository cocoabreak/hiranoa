import { beforeEach, describe, expect, it } from "vitest";
import { historyStore } from "$lib/stores/history.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { canReorderTab, reorderTab, tabMoves } from "./tab-reorder";

function add(id: string, pinned = false) {
  const tab = { id, path: `/${id}.md`, title: `${id}.md`, pinned };
  tabStore.addOrActivate(tab);
  historyStore.record(tab);
}

function order(paneId = workspaceStore.activePaneId) {
  return tabStore.forPane(paneId).tabs.map((tab) => tab.id);
}

describe("タブの並べ替え", () => {
  beforeEach(() => workspaceStore.reset());

  it("表示中のタブを1つずつ移動し、選択・履歴を保ったまま切り替え順を更新する", () => {
    add("a");
    add("b");
    add("c");
    const request = workspaceStore.beginRequest();
    expect(canReorderTab("moveLeft")).toBe(true);
    reorderTab("moveLeft");
    expect(order()).toEqual(["a", "c", "b"]);
    reorderTab("moveLeft");
    expect(order()).toEqual(["c", "a", "b"]);
    expect(canReorderTab("moveRight")).toBe(true);
    reorderTab("moveRight");
    expect(order()).toEqual(["a", "c", "b"]);
    expect(tabStore.activeTabId).toBe("c");
    expect(request.valid()).toBe(true);
    expect(historyStore.current.path).toBe("/c.md");
    expect(historyStore.peek(-1, tabStore.tabs)?.tab?.id).toBe("b");

    tabStore.cycle(1);
    expect(tabStore.activeTabId).toBe("b");
    tabStore.jumpTo(1);
    expect(tabStore.activeTabId).toBe("c");
  });

  it("通常タブの先頭とピン留めの末尾を越えず、端では折り返さない", () => {
    add("p", true);
    add("q", true);
    add("a");
    add("b");
    add("c");
    const pane = workspaceStore.activePaneId;
    reorderTab("moveToStart");
    expect(canReorderTab("moveToStart")).toBe(false);
    expect(canReorderTab("moveLeft")).toBe(false);
    reorderTab("moveLeft");
    expect(order()).toEqual(["p", "q", "c", "a", "b"]);

    expect(canReorderTab("moveToEnd", pane, "p")).toBe(true);
    reorderTab("moveToEnd", pane, "p");
    expect(canReorderTab("moveToEnd", pane, "p")).toBe(false);
    expect(canReorderTab("moveRight", pane, "p")).toBe(false);
    reorderTab("moveRight", pane, "p");
    expect(order()).toEqual(["q", "p", "c", "a", "b"]);
    expect(tabStore.tabs.filter((tab) => tab.pinned).map((tab) => tab.id)).toEqual(["q", "p"]);
    expect(tabStore.activeTabId).toBe("c");
  });

  it("対象なし・グループ内に1件だけなら全方向を無効にする", () => {
    for (const move of tabMoves) {
      expect(canReorderTab(move)).toBe(false);
      reorderTab(move);
    }
    add("p", true);
    add("a");
    for (const move of tabMoves) {
      expect(canReorderTab(move)).toBe(false);
      reorderTab(move);
    }
    expect(order()).toEqual(["p", "a"]);
  });

  it("ペインと対象を実行時に再確認し、消失しても別タブに適用しない", () => {
    const left = workspaceStore.activePaneId;
    add("a");
    add("b");
    add("c");
    const right = workspaceStore.addPane()!;
    workspaceStore.activate(right);
    add("x");
    add("y");
    reorderTab("moveLeft");
    expect(order(left)).toEqual(["a", "b", "c"]);
    expect(order(right)).toEqual(["y", "x"]);

    reorderTab("moveToEnd", left, "b");
    expect(order(left)).toEqual(["a", "c", "b"]);
    expect(tabStore.forPane(left).activeTabId).toBe("c");
    expect(workspaceStore.activePaneId).toBe(right);
    expect(canReorderTab("moveLeft", left, "b")).toBe(true);
    tabStore.close("b");
    expect(canReorderTab("moveLeft", left, "b")).toBe(false);
    reorderTab("moveLeft", left, "b");
    expect(order(left)).toEqual(["a", "c"]);
    workspaceStore.removePane(left);
    expect(canReorderTab("moveRight", left)).toBe(false);
    reorderTab("moveRight", left);
    expect(workspaceStore.activePaneId).toBe(right);
    expect(order()).toEqual(["y", "x"]);
  });
});
