import { matchParts } from "$lib/markdown/search-highlight";
import { tableView } from "$lib/markdown/table-scroll";
import { coveredTop } from "$lib/markdown/table-sticky";
import { focusReadingTarget, hasFocusTrap, isReadingTarget } from "./focus-trap";

type Destination = () => HTMLElement | Range | null | undefined;
const blocks = "p,h1,h2,h3,h4,h5,h6,li,dt,dd,blockquote,pre,td,th";

/** 一致箇所自体が見えるかを調べる。長い段落や横長の表の外枠だけでは判定しない。 */
function visible(root: HTMLElement, element: HTMLElement, rects?: DOMRectList) {
  if (
    !root.contains(element) ||
    element.closest('[hidden], [inert], [aria-hidden="true" i], button, svg, math') ||
    element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false
  )
    return false;
  const box = root.getBoundingClientRect();
  const top = box.top + root.clientTop;
  const left = box.left + root.clientLeft;
  const table = tableView(element);
  const viewport = table?.viewport.getBoundingClientRect();
  const code = element.closest("pre.shiki")?.getBoundingClientRect();
  const start = table ? coveredTop(table, top, element) : top;
  const clipLeft = Math.max(left, viewport?.left ?? left, code?.left ?? left);
  const clipRight = Math.min(
    left + root.clientWidth,
    viewport?.right ?? Infinity,
    code?.right ?? Infinity
  );
  const inside = (r: DOMRect) =>
    r.width > 0 &&
    r.height > 0 &&
    r.bottom > start &&
    r.top < top + root.clientHeight &&
    r.right > clipLeft &&
    r.left < clipRight;
  if (!rects) return inside(element.getBoundingClientRect());
  for (const rect of rects) if (inside(rect)) return true;
  return false;
}

function blockOf(root: HTMLElement, element?: Element | null) {
  const block = element?.closest<HTMLElement>(blocks);
  if (block && visible(root, block)) return block;
}

/** 保持するのはこのビューで最後に選んだ候補だけ。注釈の Range は再解決後のものを使う。 */
export function readingFocus(
  root: HTMLElement,
  current: () => boolean,
  visibleBlock: () => HTMLElement | undefined,
  lifetime: AbortSignal,
  stopPendingMove?: () => void,
  outline?: {
    arrived(): HTMLElement | undefined;
    complete(): HTMLElement | undefined;
    remind(): void;
  }
) {
  let destination: Destination | undefined;
  const clearRing = () => root.removeAttribute("data-reading-focus");
  root.addEventListener("focusout", clearRing, { signal: lifetime });
  lifetime.addEventListener("abort", clearRing, { once: true });

  function preferred(onMatch?: (block: HTMLElement, part: HTMLElement) => void) {
    const target = destination?.();
    if (target instanceof HTMLElement) {
      for (const part of matchParts(target)) {
        if (!visible(root, part, part.getClientRects())) continue;
        const block = blockOf(root, part);
        if (block) onMatch?.(block, part);
        return block;
      }
    } else if (target && !target.collapsed) {
      const start = target.startContainer.parentElement;
      if (start && visible(root, start, target.getClientRects())) return blockOf(root, start);
    }
  }

  function atTop() {
    const first = visibleBlock();
    if (first instanceof HTMLTableRowElement) {
      for (const cell of first.cells) if (visible(root, cell)) return cell;
      return;
    }
    return blockOf(root, first);
  }

  function move(target: HTMLElement) {
    focusReadingTarget(target, lifetime);
    if (document.activeElement !== target) root.focus({ preventScroll: true });
    // ポインターでパレットや検索の閉じるボタンを押したときも移動先を示す。
    if (root.contains(document.activeElement)) root.toggleAttribute("data-reading-focus", true);
  }

  function focus(afterSearch?: { block: HTMLElement | undefined }) {
    if (lifetime.aborted || !current() || hasFocusTrap() || !root.isConnected) return;
    stopPendingMove?.();
    // 検索の終了では目次の移動を早送りしない。明示した移動先は途中で見えた候補より優先。
    const arrived = afterSearch ? undefined : outline?.arrived();
    const heading = afterSearch || arrived ? undefined : outline?.complete();
    const active = document.activeElement;
    if (!heading && active instanceof HTMLElement && active !== root && visible(root, active)) {
      // 到着済みの見出しはフォーカスを移し直さず、明示的な聞き直しに応じる。
      if (!afterSearch && isReadingTarget(active)) {
        root.toggleAttribute("data-reading-focus", true);
        if (active === arrived) outline?.remind();
      }
      return;
    }
    // パレットの入力欄へ移ると見出しはフォーカスを失う。到着済みなら再スクロールせずに戻す。
    const target =
      heading ??
      (arrived && visible(root, arrived) ? arrived : undefined) ??
      (afterSearch?.block ? blockOf(root, afterSearch.block) : preferred()) ??
      atTop() ??
      root;
    move(target);
  }

  return {
    remember(next: Destination) {
      destination = next;
    },
    preferred,
    focus,
    resume(block?: HTMLElement) {
      if (lifetime.aborted || !current() || hasFocusTrap() || !root.isConnected) return;
      move(block && visible(root, block) ? block : root);
    },
  };
}
