import { DIAGRAM_MARGIN, SETTLE_LIMIT_MS } from "$lib/markdown/restore-position";
import { matchParts } from "$lib/markdown/search-highlight";
import { tableView } from "$lib/markdown/table-scroll";
import { coveredTop } from "$lib/markdown/table-sticky";
import { hasFocusTrap } from "./focus-trap";
import { isHeadingAvailable } from "./heading-focus";

type Route = "toc" | "search" | "link" | "reading";

const pending = ".mermaid-pending,.mermaid-processing";
// 本文中の HTML も同じクラスを持てる。大量の図では停止時の補正だけを行う。
const MAX_TRACKED_DIAGRAMS = 64;

interface MatchLine {
  offset: number;
  height: number;
}

function readable(root: HTMLElement, element: HTMLElement, match?: MatchLine) {
  const top = root.getBoundingClientRect().top + root.clientTop;
  const table = tableView(element);
  const start = table ? coveredTop(table, top, element) : top;
  const bottom = top + root.clientHeight;
  const rect = element.getBoundingClientRect();
  if (match) {
    const y = rect.top + match.offset;
    return y >= start && y + match.height <= bottom;
  }
  // 画面より大きな対象は先頭が読めればよい。端の数ピクセルだけでは到着としない。
  if (rect.top < start) return false;
  if (rect.height <= bottom - start) return rect.bottom <= bottom;
  const style = getComputedStyle(element);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
  return rect.top + line <= bottom;
}

// 本文の世代ごとに最新の選択だけを追う。スクロール中は測り直さない。
export function trackNavigationTarget(
  root: HTMLElement,
  current: () => boolean,
  corrected: () => void
) {
  let diagrams: Iterable<HTMLElement> | undefined;
  let move:
    | {
        route: Route;
        element: HTMLElement;
        align: () => void;
        before: HTMLElement[];
        selectedAt: number;
        arrived: boolean;
        match?: MatchLine;
      }
    | undefined;
  let observer: MutationObserver | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  function cancel(route?: Route) {
    if (!move || (route && move.route !== route)) return;
    move = undefined;
    observer?.disconnect();
    observer = undefined;
    clearTimeout(limit);
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function check() {
    frame = 0;
    if (!move) return;
    const { element, align, before } = move;
    if (!current() || hasFocusTrap() || !isHeadingAvailable(root, element)) return cancel();
    if (move.route === "reading" && document.activeElement !== element) return cancel();
    if (!readable(root, element, move.match)) {
      align();
      if (observer) corrected();
    }
    // 即時移動で通過しなかった遠くの未描画の図は待たない。
    const top = root.getBoundingClientRect().top;
    const waiting = before.filter(
      (node) =>
        root.contains(node) &&
        node.matches(pending) &&
        (node.classList.contains("mermaid-processing") ||
          node.getBoundingClientRect().bottom >= top - DIAGRAM_MARGIN)
    );
    if (!waiting.length) return cancel();
    if (!observer) {
      // Mermaid は成功・失敗・ブロックのいずれも同じ処理中に内容とクラスを更新する。
      observer = new MutationObserver(() => {
        if (!frame) frame = requestAnimationFrame(check);
      });
      limit = setTimeout(cancel, SETTLE_LIMIT_MS);
    } else observer.disconnect();
    for (const node of waiting)
      observer.observe(node, { attributes: true, attributeFilter: ["class"] });
  }

  return {
    begin(route: Route, element: HTMLElement, align: () => void) {
      cancel();
      diagrams ??= root.querySelectorAll<HTMLElement>("div.viewer-plugin--mermaid");
      const before: HTMLElement[] = [];
      for (const node of diagrams) {
        if (!(node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
        if (node.matches(pending)) before.push(node);
        if (before.length > MAX_TRACKED_DIAGRAMS) break;
      }
      if (!before.length) return;
      if (before.length > MAX_TRACKED_DIAGRAMS) before.length = 0;
      move = { route, element, align, before, selectedAt: root.scrollTop, arrived: false };
    },
    retainSearchBlock(block: HTMLElement) {
      if (!move?.arrived || move.route !== "search") return;
      // Esc でマークが外れる前に、長い段落でも表示中の一致行を見分けられるようにする。
      const top = root.getBoundingClientRect().top;
      const blockTop = block.getBoundingClientRect().top;
      const part = matchParts(move.element).find(
        (node) => block.contains(node) && node.getBoundingClientRect().bottom > top
      );
      if (!part) return;
      const line = [...part.getClientRects()].find((rect) => rect.height && rect.bottom > top);
      if (!line) return;
      move.match = { offset: line.top - blockTop, height: line.height };
      const y = blockTop - top;
      move.route = "reading";
      move.element = block;
      move.align = () => {
        const now = block.getBoundingClientRect().top - root.getBoundingClientRect().top;
        root.scrollTo({ top: root.scrollTop + now - y, behavior: "instant" });
      };
    },
    get linkStart() {
      return move?.route === "link" && !move.arrived ? move.selectedAt : undefined;
    },
    arrive(route: Route) {
      if (!move || move.route !== route || move.arrived) return;
      move.arrived = true;
      check();
    },
    cancel,
  };
}
