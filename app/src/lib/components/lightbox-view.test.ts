import { expect, it } from "vitest";
import { initialView, keyAction, moveView, type Geometry, type View } from "./lightbox-view";

const frame: Geometry = { width: 800, height: 500, left: -400, right: 400, up: -130, down: 130 };

it("表示だけを丸め、25% で止め、全体表示で位置も戻す", () => {
  let view = initialView;
  for (const value of [120, 144, 173]) {
    view = moveView(view, "zoomIn", frame);
    expect(Math.round(view.zoom * 100)).toBe(value);
  }
  expect(view.zoom).toBeCloseTo(1.728);
  for (let i = 0; i < 14; i++) view = moveView(view, "zoomOut", frame);
  expect(view.zoom).toBe(0.25);
  expect(moveView(view, "zoomOut", frame)).toBe(view);
  expect(moveView({ ...view, x: 87, y: 9 }, "fit", null)).toEqual(initialView);
});

it("矢印は見る側に進み、表示枠の10%・35%か残りの距離で止まる", () => {
  const view = { ...initialView, zoom: 1.5 };
  expect(moveView(view, "up", frame)).toBe(view);
  expect(moveView(view, "down", frame, true)).toBe(view);
  const right = moveView(view, "right", frame);
  expect(right.x).toBe(-80);
  const end = moveView(right, "right", frame, true);
  expect(end.x).toBe(-200);
  expect(moveView(end, "right", frame)).toBe(end);
  expect(moveView(end, "left", frame, true).x).toBe(80);
  const above: View = { ...view, y: 400 };
  expect(moveView(above, "down", frame).y).toBe(350);
  expect(moveView(above, "up", frame)).toBe(above);
  expect(moveView(view, "left", null)).toBe(view);
});

it("縦長の SVG に残る左右の余白を移動先に含めない", () => {
  const tall = { width: 900, height: 600, left: -150, right: 150, up: -300, down: 300 };
  const view = moveView(initialView, "zoomIn", tall);
  expect(moveView(view, "left", tall)).toBe(view);
  expect(moveView(view, "right", tall)).toBe(view);
  expect(moveView(view, "up", tall).y).toBe(60);
  expect(moveView(view, "down", tall, true).y).toBe(-60);
});

it("加減算、全体表示、矢印だけを拾い、IME や他の修飾キーを横取りしない", () => {
  const action = (key: string, options: ConstructorParameters<typeof KeyboardEvent>[1] = {}) =>
    keyAction(new KeyboardEvent("keydown", { key, ...options }));
  for (const ctrlKey of [true, false]) {
    expect(action("+", { ctrlKey, shiftKey: true })).toBe("zoomIn");
    expect(action("=", { ctrlKey })).toBe("zoomIn");
    expect(action("-", { ctrlKey, code: "NumpadSubtract" })).toBe("zoomOut");
    expect(action("0", { ctrlKey })).toBe("fit");
  }
  expect(action("ArrowLeft", { shiftKey: true })).toBe("left");
  expect(action("ArrowUp", { isComposing: true })).toBeNull();
  expect(action("ArrowRight", { ctrlKey: true, altKey: true })).toBeNull();
  expect(action("ArrowUp", { ctrlKey: true })).toBeNull();
  expect(action("0", { metaKey: true })).toBeNull();
  expect(action("Enter")).toBeNull();
});
