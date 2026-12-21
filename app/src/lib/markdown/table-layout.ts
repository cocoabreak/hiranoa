const MAX_EXTRA = 8;
const FOCUS_SPACE = 4;
const PAGE_FRACTION = 0.8;
const HEADER_HEIGHT_DIVISOR = 3;

/** 追従後も表の文字を 1 行残す。3 分の 1 の上限は列見出しだけに適用する。 */
export function stickyHeights(height: number, bar: number, head: number, line: number) {
  const combined = bar + head;
  return {
    bar: bar + line <= height ? bar : 0,
    head: combined * HEADER_HEIGHT_DIVISOR <= height && combined + line <= height ? head : 0,
  };
}

// 本文上端を 0 とする。見出し自体の高さを最後のデータ行の手前に確保する。
export function headerShift(normal: number, end: number, bar: number, head: number) {
  const shift = Math.min(bar, end - head) - normal;
  return head && Number.isFinite(shift) ? Math.max(0, shift) : 0;
}

export function endSpace(available: number, line: number, row: number, below: number) {
  return below + (row <= available ? row : line);
}

// 幅 0 は非表示。表示中の表が収まった場合と区別して直前の列を残す。
export function tableWidth(width: number, content: number, rightSpace: number) {
  if (!width) return;
  const max = Math.max(0, content - width);
  return max <= MAX_EXTRA && max + FOCUS_SPACE <= rightSpace
    ? { extra: max, max: 0 }
    : { extra: 0, max };
}

export function tablePosition(distance: number, max: number) {
  const x = Math.max(0, Math.min(max, distance));
  // 1 px だけ動ける場合も、中央で両方を無効にしない。
  const edge = Math.min(1, max / 2);
  return { x, left: max > 0 && x >= edge, right: max > 0 && max - x >= edge };
}

export function tableStep(x: number, width: number, max: number, direction: -1 | 1) {
  return tablePosition(x + direction * width * PAGE_FRACTION, max).x;
}

type Bounds = Pick<DOMRect, "left" | "right">;

export function revealOffset(
  view: Bounds,
  target: Bounds,
  margin: number,
  rtl: boolean,
  start = target
) {
  const spare = view.right - view.left - (target.right - target.left);
  if (spare < 0) return rtl ? start.right - view.right + margin : start.left - view.left - margin;
  const inset = Math.min(margin, spare / 2);
  const left = target.left - view.left - inset;
  const right = target.right - view.right + inset;
  return Math.min(0, left) || Math.max(0, right);
}
