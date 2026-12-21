import { describe, expect, it } from "vitest";
import {
  tableWidth,
  tablePosition,
  tableStep,
  revealOffset,
  stickyHeights,
  headerShift,
  endSpace,
} from "./table-layout";

describe("表の縦位置", () => {
  it.each([
    [600, 46, 154, 46, 154],
    [600, 46, 154.25, 46, 0],
    [600, 69.5, 130.5, 69.5, 130.5],
    [600, 0, 200, 0, 200],
    [600, 0, 200.25, 0, 0],
    [550, 46, 154, 46, 0],
    [70, 46, 30, 46, 0],
    [69, 46, 30, 0, 0],
    [30, 0, 10, 0, 0],
  ])("本文高 %d、操作バー %d、見出し %d で文字 1 行を確保する", (height, b, c, bar, head) => {
    expect(stickyHeights(height, b, c, 24)).toEqual({ bar, head });
  });

  it("見出しの通常位置から求め、上り下りとも押し上げ中の下端を最終行に揃える", () => {
    for (const [normal, end, expected] of [
      [80, 310, 80],
      [46, 276, 46],
      [-100, 130, 46],
      [-150, 80, 26],
      [-230, 0, -54],
      [-150, 80, 26],
      [-100, 130, 46],
      [80, 310, 80],
    ]) {
      expect(normal + headerShift(normal, end, 46, 54)).toBe(expected);
    }
    expect(headerShift(-75.5, 200, 0, 48)).toBe(75.5);
    expect(headerShift(-75, 200, 46, 0)).toBe(0);
    expect(headerShift(-75, Number.NaN, 46, 54)).toBe(0);
  });

  it("脚部や下端バーを行高に含めず、残りの高さを超える行だけ末尾 1 行を残す", () => {
    expect(endSpace(240, 24, 240, 45)).toBe(285);
    expect(endSpace(240, 24, 240.25, 45)).toBe(69);
  });
});

describe("表の横位置", () => {
  it("未計測・通常幅・右余白で吸収できる幅を区別する", () => {
    expect(tableWidth(0, 400, 20)).toBeUndefined();
    expect(tableWidth(400, 400, 20)).toEqual({ extra: 0, max: 0 });
    expect(tableWidth(400, 401, 5)).toEqual({ extra: 1, max: 0 });
    expect(tableWidth(400, 408, 12)).toEqual({ extra: 8, max: 0 });
    expect(tableWidth(400, 409, 20)).toEqual({ extra: 0, max: 9 });
    expect(tableWidth(400, 408, 11.9)).toEqual({ extra: 0, max: 8 });
    expect(tableWidth(400, 401, 0)).toEqual({ extra: 0, max: 1 });
  });

  it("可動幅が 1px でも左右を同時に無効にしない", () => {
    expect(tablePosition(0, 1)).toEqual({ x: 0, left: false, right: true });
    expect(tablePosition(0.5, 1)).toEqual({ x: 0.5, left: true, right: true });
    expect(tablePosition(1, 1)).toEqual({ x: 1, left: true, right: false });
    expect(tablePosition(1, 100).left).toBe(true);
    expect(tablePosition(99.4, 100).right).toBe(false);
    expect(tablePosition(101, 100).x).toBe(100);
    expect(tablePosition(-1, 100).x).toBe(0);
  });

  it("表示幅の 8 割ずつ移動し、端で止まる", () => {
    expect(tableStep(0, 300, 800, 1)).toBe(240);
    expect(tableStep(240, 300, 800, 1)).toBe(480);
    expect(tableStep(720, 300, 800, 1)).toBe(800);
    expect(tableStep(800, 300, 800, 1)).toBe(800);
    expect(tableStep(800, 300, 800, -1)).toBe(560);
    expect(tableStep(20, 300, 800, -1)).toBe(0);
  });

  it("枠を含めた表示に必要な最短距離だけ動かし、長過ぎる場合は読み始めに寄せる", () => {
    const view = { left: 10, right: 110 };
    expect(revealOffset(view, { left: 20, right: 100 }, 2, false)).toBe(0);
    expect(revealOffset(view, { left: 30, right: 121 }, 2, false)).toBe(13);
    expect(revealOffset(view, { left: 20, right: 121 }, 2, false)).toBe(8);
    expect(revealOffset(view, { left: -5, right: 85 }, 2, false)).toBe(-17);
    expect(revealOffset(view, { left: 0, right: 180 }, 2, false)).toBe(-12);
    expect(revealOffset(view, { left: 0, right: 180 }, 2, true)).toBe(72);
    expect(revealOffset(view, { left: 10, right: 110 }, 2, false)).toBe(0);
  });
});
