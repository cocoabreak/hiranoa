import { fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { resizeDrag, type ResizeDragOptions } from "./resize-drag";

function setup(overrides: Partial<ResizeDragOptions> = {}) {
  const node = document.createElement("div");
  const onchange = vi.fn();
  const oncommit = vi.fn();
  const ondragchange = vi.fn();
  Object.defineProperty(node, "setPointerCapture", { value: vi.fn(), configurable: true });
  const options: ResizeDragOptions = {
    edge: "right",
    size: 224,
    min: 160,
    max: 480,
    defaultSize: 224,
    onchange,
    oncommit,
    ondragchange,
    ...overrides,
  };
  return { node, options, action: resizeDrag(node, options), onchange, oncommit, ondragchange };
}

describe("resizeDrag", () => {
  it.each(["lostPointerCapture", "pointerCancel"] as const)(
    "%s で途中の幅を保存せず元に戻す",
    async (type) => {
      const { node, action, onchange, oncommit, ondragchange } = setup();

      await fireEvent.pointerDown(node, { button: 0, isPrimary: true, pointerId: 1, clientX: 100 });
      await fireEvent.pointerMove(node, { pointerId: 1, clientX: 120 });
      expect(onchange).toHaveBeenLastCalledWith(244);
      await fireEvent[type](node, { pointerId: 1 });
      await fireEvent.pointerUp(node, { pointerId: 1 });

      expect(ondragchange.mock.calls).toEqual([[true], [false]]);
      expect(onchange).toHaveBeenLastCalledWith(224);
      expect(oncommit).not.toHaveBeenCalled();
      action.destroy();
    }
  );

  it.each(["right", "left"] as const)(
    "%s は上限からすぐ戻れ、同じポインターの終了だけ確定する",
    async (edge) => {
      const { node, action, onchange, oncommit } = setup({ edge, max: 271 });
      const dir = edge === "right" ? 1 : -1;
      await fireEvent.pointerDown(node, { button: 0, isPrimary: true, pointerId: 1, clientX: 200 });
      await fireEvent.pointerMove(node, { pointerId: 2, clientX: 100 });
      await fireEvent.pointerUp(node, { pointerId: 2 });
      expect(onchange).not.toHaveBeenCalled();
      await fireEvent.pointerMove(node, { pointerId: 1, clientX: 200 + dir * 72 });
      expect(onchange).toHaveBeenLastCalledWith(271);
      await fireEvent.pointerMove(node, { pointerId: 1, clientX: 200 + dir * 62 });
      expect(onchange).toHaveBeenLastCalledWith(261);
      expect(oncommit).not.toHaveBeenCalled();
      await fireEvent.pointerUp(node, { pointerId: 1, clientX: 200 + dir * 62 });
      await fireEvent.lostPointerCapture(node, { pointerId: 1 });
      expect(oncommit.mock.calls).toEqual([[261]]);
      action.destroy();
    }
  );

  it("操作中の上限変更に追従し、境界の破棄では途中の幅を残さない", async () => {
    const { node, options, action, onchange, oncommit, ondragchange } = setup();
    await fireEvent.pointerDown(node, { button: 0, isPrimary: true, pointerId: 1, clientX: 200 });
    await fireEvent.pointerMove(node, { pointerId: 1, clientX: 300 });
    action.update({ ...options, size: 324, max: 271 });
    await fireEvent.pointerMove(node, { pointerId: 1, clientX: 290 });
    action.destroy();
    expect(onchange.mock.calls).toEqual([[324], [271], [261], [224]]);
    expect(ondragchange.mock.calls).toEqual([[true], [false]]);
    expect(oncommit).not.toHaveBeenCalled();
  });

  it("分割比率は小数を保ち、基準幅を変えた場合は確定しない", async () => {
    const { node, action, options, onchange, oncommit } = setup({
      ratioBase: 917,
      size: 0.5,
      min: 280 / 917,
      max: 1 - 280 / 917,
      defaultSize: 0.5,
    });
    node.hasPointerCapture = () => true;
    node.releasePointerCapture = vi.fn();
    await fireEvent.pointerDown(node, { button: 0, isPrimary: true, pointerId: 1, clientX: 100 });
    await fireEvent.pointerMove(node, { pointerId: 1, clientX: 200 });
    expect(onchange).toHaveBeenLastCalledWith(0.5 + 100 / 917);
    action.update({ ...options, ratioBase: 577 });
    await fireEvent.pointerUp(node, { pointerId: 1 });
    expect(node.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(onchange).toHaveBeenLastCalledWith(0.5);
    expect(oncommit).not.toHaveBeenCalled();
    action.destroy();
  });

  it("既定幅が現在の上限を超えていてもダブルクリックで常設を維持する", async () => {
    const { node, action, onchange, oncommit } = setup({ size: 165, max: 180 });
    await fireEvent.dblClick(node);
    expect(onchange).toHaveBeenCalledWith(180);
    expect(oncommit).toHaveBeenCalledWith(180);
    action.destroy();
  });

  it("主ポインターの左ボタン以外ではドラッグを開始しない", async () => {
    const { node, action, oncommit, ondragchange } = setup();

    await fireEvent.pointerDown(node, { button: 2, isPrimary: true, pointerId: 1 });
    await fireEvent.pointerDown(node, { button: 0, isPrimary: false, pointerId: 2 });
    await fireEvent.pointerUp(node, { pointerId: 2 });

    expect(ondragchange).not.toHaveBeenCalled();
    expect(oncommit).not.toHaveBeenCalled();
    action.destroy();
  });
});
