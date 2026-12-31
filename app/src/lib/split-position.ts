export const PANE_MIN_WIDTH = 280;
export const SPLIT_HANDLE_WIDTH = 6;
export const SPLIT_STEP = 0.02;

export function splitPosition(width: number, saved: number) {
  const available = width - SPLIT_HANDLE_WIDTH;
  if (available < 2 * PANE_MIN_WIDTH) return null;
  const min = Math.max(0.2, PANE_MIN_WIDTH / available);
  const max = 1 - min;
  const ratio = Math.max(min, Math.min(max, saved));
  return { available, min, max, ratio };
}

export type SplitPosition = NonNullable<ReturnType<typeof splitPosition>>;

export function sameRatio(a: number, b: number) {
  return Math.abs(a - b) < 1e-10;
}

// 等分と端が同じ表示になるときだけ桁を増やす。保存と操作は丸め前の値を使う。
export function splitPercentages(position: SplitPosition, current = position.ratio) {
  const { min, max } = position;
  let scale = 10;
  const units = (ratio: number) => Math.round(ratio * 100 * scale);
  const indistinguishable = (a: number, b: number) => !sameRatio(a, b) && units(a) === units(b);
  while (
    scale < 10000 &&
    (indistinguishable(min, 0.5) ||
      indistinguishable(max, 0.5) ||
      [min, 0.5, max].some((value) => indistinguishable(current, value)) ||
      units(min) + units(max) !== 100 * scale)
  )
    scale *= 10;
  const left = units(current);
  return {
    min: units(min) / scale,
    max: units(max) / scale,
    left: left / scale,
    right: (100 * scale - left) / scale,
  };
}

export function nextSplitRatio(position: SplitPosition, step: number) {
  const { ratio, min, max } = position;
  const next = step === 0 ? 0.5 : Math.max(min, Math.min(max, ratio + step));
  return sameRatio(next, ratio) ? ratio : next;
}
