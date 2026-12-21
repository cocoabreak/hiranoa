import { i18n } from "$lib/i18n/index.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";

export const tabMoves = ["moveLeft", "moveRight", "moveToStart", "moveToEnd"] as const;
type TabMove = (typeof tabMoves)[number];

export function isTabReorderCommand(id: string) {
  return tabMoves.some((move) => id === `tab.${move}`);
}

// 同じペインのタブバーだけに、DOM 更新前にフォーカスを記録する機会を渡す。
type Feedback = (id: string, message: string) => void;
const feedback = new Map<string, Feedback>();

export function onTabReorder(paneId: string, listener: Feedback) {
  feedback.set(paneId, listener);
  return () => feedback.delete(paneId);
}

function planMove(move: TabMove, paneId: string, id?: string) {
  if (!workspaceStore.hasPane(paneId)) return;
  const pane = tabStore.forPane(paneId);
  const tabs = pane.tabs;
  const index = tabs.findIndex((tab) => tab.id === (id ?? pane.activeTabId));
  const tab = tabs[index];
  if (!tab) return;

  // ピン留めタブは常に通常タブより前に並ぶ。
  const pinned = tabs.filter((item) => item.pinned).length;
  const first = tab.pinned ? 0 : pinned;
  const last = (tab.pinned ? pinned : tabs.length) - 1;
  const target = {
    moveLeft: Math.max(first, index - 1),
    moveRight: Math.min(last, index + 1),
    moveToStart: first,
    moveToEnd: last,
  }[move];
  return { pane, tab, index, first, last, target };
}

export function canReorderTab(move: TabMove, paneId = workspaceStore.activePaneId, id?: string) {
  const plan = planMove(move, paneId, id);
  return !!plan && plan.index !== plan.target;
}

export function reorderTab(move: TabMove, paneId = workspaceStore.activePaneId, id?: string) {
  const plan = planMove(move, paneId, id);
  if (!plan) return;
  const { pane, tab, index, first, last, target } = plan;
  const m = i18n.m.tabs;
  const notify = feedback.get(paneId);
  if (index === target) {
    notify?.(tab.id, move === "moveLeft" || move === "moveToStart" ? m.atStart : m.atEnd);
    return;
  }
  pane.moveToIndex(tab.id, target);
  const count = last - first + 1;
  const group =
    count === pane.tabs.length ? undefined : tab.pinned ? m.pinnedGroup : m.regularGroup;
  notify?.(tab.id, m.moved(tab.title, target - first + 1, count, group));
}
