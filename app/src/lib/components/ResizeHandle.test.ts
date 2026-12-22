import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import ResizeHandle from "./ResizeHandle.svelte";

function setup(edge: "right" | "bottom") {
  const props = {
    edge,
    size: 224,
    min: 160,
    max: 480,
    defaultSize: 224,
    onchange: vi.fn<(size: number) => void>(),
    oncommit: vi.fn<(size: number) => void>(),
    label: edge === "right" ? "Resize sidebar" : "Resize outline",
  };
  const view = render(ResizeHandle, { props });
  const handle = view.getByRole("separator", { name: props.label });
  return { view, handle, props };
}

describe("ResizeHandle", () => {
  it("ポインター操作後に残らないfocus-visibleリングを使う", () => {
    const { handle } = setup("right");
    expect(handle).toHaveClass("focus-visible:ring-2");
    expect(handle).not.toHaveClass("focus:ring-2");
  });

  it.each([
    ["right", "vertical", "ArrowRight"],
    ["bottom", "horizontal", "ArrowDown"],
  ] as const)(
    "キーで調整した値を区切りに反映し、フォーカスを保つ (%s)",
    async (edge, orientation, key) => {
      const { view, handle, props } = setup(edge);
      expect(handle.tabIndex).toBe(0);
      expect(handle).toHaveAttribute("aria-orientation", orientation);
      expect(handle).toHaveAttribute("aria-valuemin", "160");
      expect(handle).toHaveAttribute("aria-valuemax", "480");
      expect(handle).toHaveAttribute("aria-valuenow", "224");
      handle.focus();
      await fireEvent.keyDown(handle, { key, shiftKey: true });
      expect(props.onchange).toHaveBeenCalledWith(274);
      expect(props.oncommit).toHaveBeenCalledWith(274);
      await view.rerender({ size: props.onchange.mock.calls[0][0] });
      expect(handle).toHaveAttribute("aria-valuenow", "274");
      expect(handle).toHaveFocus();
    }
  );
});
