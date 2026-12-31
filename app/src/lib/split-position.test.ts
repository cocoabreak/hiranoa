import { describe, it, expect } from "vitest";
import { splitPosition, nextSplitRatio, splitPercentages, SPLIT_STEP } from "./split-position";

describe("左右の分割位置", () => {
  it("各 280 と境界 6 が必要。等分固定時は操作しても動かない", () => {
    expect(splitPosition(565, 0.6)).toBeNull();
    const p = splitPosition(566, 0.6)!;
    expect(p).toEqual({ available: 560, min: 0.5, max: 0.5, ratio: 0.5 });
    for (const step of [SPLIT_STEP, -SPLIT_STEP, 0]) expect(nextSplitRatio(p, step)).toBe(0.5);
  });
  it("幅 860 では残り 8.5px だけ進み、保存比率が範囲外でも表示位置から戻せる", () => {
    const p = splitPosition(583, 0.5)!;
    expect(nextSplitRatio(p, SPLIT_STEP) * p.available).toBeCloseTo(297);
    const limit = splitPosition(583, 0.6)!;
    expect(splitPercentages(limit).left).toBe(51.5);
    expect(nextSplitRatio(limit, SPLIT_STEP)).toBe(limit.ratio);
    expect(nextSplitRatio(limit, -SPLIT_STEP) * limit.available).toBeCloseTo(285.46);
    expect(nextSplitRatio(limit, 0)).toBe(0.5);
  });
  it("表示の合計は 100%。端と等分を見分けられる桁で表示する", () => {
    const narrow = splitPosition(566.5, 0.6)!;
    expect(splitPercentages(narrow)).toEqual({ min: 49.96, max: 50.04, left: 50.04, right: 49.96 });
    expect(splitPercentages(narrow, nextSplitRatio(narrow, 0)).left).toBe(50);
    const bounds = splitPercentages(splitPosition(646, 0.3)!);
    expect(bounds.left + bounds.right).toBe(100);
    expect(splitPercentages(splitPosition(923, 0.5001)!).left).toBe(50.01);
  });
  it("小数幅、最小幅付近、広幅で左右の下限と保存上限を守る", () => {
    for (const width of [566, 566.5, 567, 583, 923, 1406, 1800])
      for (const value of [0.2, 0.4, 0.5, 0.68, 0.8]) {
        const p = splitPosition(width, value)!;
        for (const ratio of [
          p.ratio,
          nextSplitRatio(p, SPLIT_STEP),
          nextSplitRatio(p, -SPLIT_STEP),
        ]) {
          expect(Math.min(ratio, 1 - ratio) * p.available).toBeGreaterThanOrEqual(280 - 1e-8);
          expect(ratio).toBeGreaterThanOrEqual(0.2);
          expect(ratio).toBeLessThanOrEqual(0.8);
        }
      }
    expect(splitPosition(1800, 0.8)).toMatchObject({ min: 0.2, max: 0.8, ratio: 0.8 });
  });
});
