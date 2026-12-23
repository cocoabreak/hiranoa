import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";

type TabFeedback =
  { kind: "switch"; id: string } | { kind: "reorder"; id: string; message: string };

// DOM が更新される前に、操作したペインのタブバーだけへ伝える。
const listeners = new Map<string, (result: TabFeedback) => void>();

export function onTabFeedback(paneId: string, listener: (result: TabFeedback) => void) {
  listeners.set(paneId, listener);
  return () => listeners.delete(paneId);
}

export function notifyTab(paneId: string, result: TabFeedback) {
  listeners.get(paneId)?.(result);
}

// ボタンの直接操作やセッション復元による選択変更は通知しない。
export function switchTab(target: "next" | "prev" | number) {
  const paneId = workspaceStore.activePaneId;
  const pane = tabStore.forPane(paneId);
  const previous = pane.activeTabId;
  if (typeof target === "number") pane.jumpTo(target);
  else pane.cycle(target === "next" ? 1 : -1);
  const id = pane.activeTabId;
  if (id && id !== previous) notifyTab(paneId, { kind: "switch", id });
}
