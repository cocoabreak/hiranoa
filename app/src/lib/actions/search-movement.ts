import type { readingPositions } from "$lib/markdown/reading-position";
import type { createHistoryStore, Location } from "$lib/stores/history.svelte";
import type { Tab } from "$lib/types";

// 一つの候補へのスクロールと、検索を開いてから閉じるまでの訪問は寿命が異なる。
// 要素やタイマーはこの本文だけに持たせ、再描画しても起点はペインの履歴に残す。
export function trackSearchMovement(
  root: HTMLElement,
  tab: Tab,
  history: ReturnType<typeof createHistoryStore>,
  positions: ReturnType<typeof readingPositions>,
  visible: () => boolean,
  current: () => Location
) {
  let start: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let originTop: number | undefined;
  let height = 0;

  // 一覧を閉じると文末の両位置が同じ高さに収まる場合がある。
  function measure(origin: Location, refresh: boolean) {
    if (refresh || height !== root.scrollHeight) {
      height = root.scrollHeight;
      const position = origin.position;
      const point = position.top === 0 ? { top: 0 } : positions.locate(position, false);
      originTop = point?.provisional ? undefined : point?.top;
    }
    const top = root.scrollTop;
    const limit = Math.max(0, height - root.clientHeight);
    const panel = root.parentElement?.querySelector(":scope > .find-panel");
    const closedLimit = Math.max(0, limit - (panel?.getBoundingClientRect().height ?? 0));
    const away = (max: number) =>
      originTop === undefined ||
      Math.abs(Math.min(max, Math.max(0, originTop)) - Math.min(max, top)) >= 1;
    return {
      top,
      away: away(limit),
      closedTop: Math.min(top, closedLimit),
      closedAway: away(closedLimit),
    };
  }

  function preview(refresh = false) {
    const pending = history.search;
    if (!pending || !visible()) return;
    const moved = start !== undefined && Math.abs(root.scrollTop - start) >= 1;
    if (!pending.moved && !moved) return;
    history.previewSearch(moved, measure(pending.origin, refresh));
  }

  function stop() {
    if (start === undefined) return;
    clearTimeout(timer);
    root.scrollTo?.({ top: root.scrollTop, behavior: "instant" });
    preview(true);
    start = undefined;
  }

  function settled() {
    clearTimeout(timer);
    preview(true);
    start = undefined;
  }

  return {
    move(element: HTMLElement) {
      stop();
      height = 0;
      start = root.scrollTop;
      timer = setTimeout(settled, 250);
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      preview(true);
    },
    scroll() {
      if (start !== undefined) {
        clearTimeout(timer);
        timer = setTimeout(settled, 150);
      }
      preview();
    },
    resize: () => preview(true),
    stop,
    settled() {
      // 中断した前の候補の scrollend が次の移動開始前に届くことがある。
      if (start !== undefined && root.scrollTop === start) return;
      settled();
    },
    finish(accept?: () => boolean) {
      stop();
      // 目次では展開前に測り、見出しを実際に表示できた場合にだけ区切る。
      const pending = history.search;
      const destination = pending && visible() ? current() : undefined;
      const away = !!pending && !!destination && measure(pending.origin, true).away;
      if (accept && !accept()) return false;
      if (destination) history.finishSearch(tab, destination, away);
      return true;
    },
  };
}
