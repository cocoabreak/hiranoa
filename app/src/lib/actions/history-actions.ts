import { captureOpenTarget } from "./workspace-actions";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { historyStore, type Direction } from "$lib/stores/history.svelte";
import { readingPositionStore } from "$lib/stores/reading-position.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { contentStore } from "$lib/stores/content.svelte";
import { panels } from "./panels.svelte";
import { searchStore } from "$lib/stores/search.svelte";

// ペインの取得と候補の参照を分離する。遅延生成したストアでも最初の訪問から
// Titlebar の両方向の derived が entries と現在地の変更を購読できるようにする。
export function navigationFor(paneId: string) {
  const tabs = tabStore.forPane(paneId);
  const history = historyStore.forPane(paneId);
  function candidate(direction: Direction) {
    return history.peek(direction, tabs.tabs, tabs.activeTabId);
  }
  function label(direction: Direction) {
    const dest = candidate(direction);
    if (!dest) return;
    const { tab, location, entry } = dest;
    const heading =
      tab && location?.revision === contentStore.revision(tab.path) && location.heading;
    if (!heading) return entry.title;
    return tab.id === tabs.activeTabId ? heading : entry.title + "\n" + heading;
  }
  return { candidate, label };
}

export function historyCandidate(direction: Direction, paneId = workspaceStore.activePaneId) {
  return navigationFor(paneId).candidate(direction);
}

export async function navigateHistory(direction: Direction): Promise<void> {
  const paneId = workspaceStore.activePaneId;
  const history = historyStore.forPane(paneId);
  const tabs = tabStore.forPane(paneId);
  if (!historyCandidate(direction, paneId)) return;
  const pending = history.request;
  if (pending?.valid() && !pending.retry && pending.direction === direction) return;

  const search = searchStore.forPane(paneId);
  if (search.open) search.closeSearch();

  // 進行中の滑らかなスクロールをここで精算し、実際の停止位置から引き直す。
  const view = readingPositionStore.active(paneId);
  view?.leave();
  let dest = historyCandidate(direction, paneId);
  if (!dest) return;
  panels.closeTocDrawer();
  const target = captureOpenTarget(paneId);
  while (dest && target.valid()) {
    const travel = history.begin(dest, direction, target.valid);
    if (dest.tab) {
      if (tabs.activeTabId !== dest.tab.id) tabs.setActive(dest.tab.id, false);
      else view?.navigate();
      // 別タブの場合は本文の描画後、対象ビューが検証して確定する。
      return;
    }

    const entry = dest.entry;
    const opened = await import("./reopen-document")
      .then(({ reopenDocument }) => reopenDocument(entry, target, () => history.request === travel))
      .catch(() => false);
    if (history.request !== travel || opened === true) return;
    if (opened !== "missing" || !target.valid()) {
      history.cancel(travel);
      return;
    }
    history.missing(travel);
    dest = historyCandidate(direction, paneId);
  }
}
