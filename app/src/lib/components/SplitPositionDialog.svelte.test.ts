import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, it, expect, vi } from "vitest";
import { i18n } from "$lib/i18n/index.svelte";
import { splitPosition } from "$lib/split-position";
import SplitPositionDialog from "./SplitPositionDialog.svelte";

afterEach(() => {
  cleanup();
  i18n.setLocale("ja");
});
function show(width: number, split = true) {
  const onadjust = vi.fn(),
    onclose = vi.fn();
  const result = render(SplitPositionDialog, {
    split,
    position: split ? splitPosition(width, 0.6) : null,
    onadjust,
    onclose,
  });
  return { ...result, onadjust, onclose };
}
const button = (name: string) => screen.getByRole("button", { name });

describe("左右の分割位置ダイアログ", () => {
  it("上限で無効な操作を抑え、狭幅・固定時も起点を保つ", async () => {
    i18n.setLocale("ja");
    const { rerender, onadjust } = show(583);
    await tick();
    expect(screen.getByRole("dialog", { name: "左右の分割位置" })).toHaveTextContent(
      "左 51.5% ／ 右 48.5%"
    );
    const wider = button("左を広げる");
    expect(wider).toHaveAttribute("aria-disabled", "true");
    await fireEvent.click(wider);
    await fireEvent.click(button("右を広げる"));
    await fireEvent.click(button("等分に戻す"));
    wider.focus();
    for (const width of [566, 565]) {
      await rerender({ position: splitPosition(width, 0.6) });
      expect(wider).toHaveFocus();
      for (const name of ["左を広げる", "右を広げる", "等分に戻す"]) {
        expect(button(name)).toHaveAttribute("aria-disabled", "true");
        await fireEvent.click(button(name));
      }
    }
    expect(onadjust.mock.calls).toEqual([[-0.02], [0]]);
  });
  it("最小幅をわずかに超えるときも等分操作の前後を区別する", async () => {
    i18n.setLocale("ja");
    const { rerender, onadjust } = show(566.5);
    const equal = button("等分に戻す");
    expect(screen.getByText("左 50.04% ／ 右 49.96%")).toBeInTheDocument();
    await fireEvent.click(equal);
    expect(onadjust).toHaveBeenCalledWith(0);
    await rerender({ position: splitPosition(566.5, 0.5) });
    expect(screen.getByText("左 50% ／ 右 50%")).toBeInTheDocument();
    expect(equal).toHaveAttribute("aria-disabled", "true");
  });
  it("未分割を英語で案内し、Esc で閉じる", async () => {
    i18n.setLocale("en");
    const { onclose } = show(923, false);
    await tick();
    const dialog = screen.getByRole("dialog", { name: "Split position" });
    expect(dialog).toHaveTextContent("Split the document");
    expect(button("Widen left")).toHaveAttribute("aria-disabled", "true");
    await fireEvent.keyDown(button("Equal widths"), { key: "Escape" });
    expect(onclose).toHaveBeenCalledOnce();
  });
});
