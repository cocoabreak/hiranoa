import type { readingPositions } from "$lib/markdown/reading-position";
import { matchParts } from "$lib/markdown/search-highlight";
import {
  revealInTable,
  revealTableHeader,
  tableInset,
  tableView,
} from "$lib/markdown/table-scroll";
import type { createHistoryStore, Location } from "$lib/stores/history.svelte";
import type { Tab } from "$lib/types";
import { revealHeading } from "./heading-focus";
import type { trackNavigationTarget } from "./navigation-target";

const MATCH_MARGIN = 2;

// 一つの候補へのスクロールと、検索を開いてから閉じるまでの訪問は寿命が異なる。
// 要素やタイマーはこの本文だけに持たせ、再描画しても起点はペインの履歴に残す。
export function trackSearchMovement(
  root: HTMLElement,
  tab: Tab,
  history: ReturnType<typeof createHistoryStore>,
  positions: ReturnType<typeof readingPositions>,
  visible: () => boolean,
  current: () => Location,
  navigation: ReturnType<typeof trackNavigationTarget>
) {
  let start: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let originTop: number | undefined;
  let closedOrigin: number | undefined;
  let closedHeight = 0;
  let height = 0;

  // 一覧を閉じると文末の両位置が同じ高さに収まる場合がある。
  function measure(origin: Location, refresh: boolean) {
    const panel = root.parentElement?.querySelector(":scope > .find-panel");
    const afterClose = Math.round(root.clientHeight + (panel?.getBoundingClientRect().height ?? 0));
    if (refresh || height !== root.scrollHeight || closedHeight !== afterClose) {
      height = root.scrollHeight;
      closedHeight = afterClose;
      const position = origin.position;
      const point = position.top === 0 ? { top: 0 } : positions.locate(position, false);
      originTop = point?.provisional ? undefined : point?.top;
      // 一覧を閉じたときに列見出しが追従を再開すると、同じ行の復元座標も変わる。
      closedOrigin =
        position.top && position.anchor?.tag === "TR" && afterClose !== root.clientHeight
          ? positions.locate(position, false, afterClose)?.top
          : originTop;
    }
    const top = root.scrollTop;
    const limit = Math.max(0, height - root.clientHeight);
    const closedLimit = Math.max(0, height - afterClose);
    const away = (max: number, from: number | undefined) =>
      from === undefined || Math.abs(Math.min(max, Math.max(0, from)) - Math.min(max, top)) >= 1;
    return {
      top,
      away: away(limit, originTop),
      closedTop: Math.min(top, closedLimit),
      closedAway: away(closedLimit, closedOrigin),
    };
  }

  function preview(refresh = false) {
    const pending = history.search;
    if (!pending || !visible()) return;
    const moved = start !== undefined && Math.abs(root.scrollTop - start) >= 1;
    if (!pending.moved && !moved) return;
    history.previewSearch(moved, measure(pending.origin, refresh));
  }

  function stop(only?: "pending") {
    // F6 では移動中の候補だけを止め、到着した一致を図の描画後も保つ。
    if (only === "pending" && start === undefined) return;
    navigation.cancel("search");
    if (start === undefined) return;
    clearTimeout(timer);
    root.scrollTo?.({ top: root.scrollTop, behavior: "instant" });
    preview(true);
    start = undefined;
  }

  function settled() {
    navigation.arrive("search");
    clearTimeout(timer);
    preview(true);
    start = undefined;
  }

  return {
    move(element: HTMLElement) {
      stop();
      const table = tableView(element);
      if (table) {
        // 起点の記録後、明示された移動先の折りたたみだけを開いて実幅を確定する。
        if (!revealHeading(root, element)) return;
        table.measure();
      }
      height = 0;
      start = root.scrollTop;
      timer = setTimeout(settled, 250);
      function align(behavior: "smooth" | "instant") {
        if (table) {
          const parts = matchParts(element);
          const firstLine = revealInTable(table, parts, MATCH_MARGIN);
          const rect = firstLine ?? element.getBoundingClientRect();
          if (revealTableHeader(table, element, rect, 0, behavior)) return;
          const inset = tableInset(table, rect.top);
          const center = (root.clientHeight - rect.height) / 2;
          // 低い画面で中央が隠れる時だけ、バー下の読める範囲の中央へ寄せる。
          // 長い一致も、先頭に合わせた列を scrollIntoView で再び動かさない。
          if (center < inset || firstLine) {
            const offset = center < inset ? Math.max(inset, center + inset / 2) : center;
            root.scrollTo({
              top:
                root.scrollTop +
                rect.top -
                root.getBoundingClientRect().top -
                root.clientTop -
                offset,
              behavior,
            });
          } else element.scrollIntoView({ behavior, block: "center", inline: "nearest" });
        } else element.scrollIntoView({ behavior, block: "center" });
      }
      navigation.begin("search", element, () => align("instant"));
      align("smooth");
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
