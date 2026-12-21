import { describe, expect, it } from "vitest";
import { isPickerCommand, keymap, shortcutForCommand } from "./keymap";

describe("picker shortcuts", () => {
  it("本文へ移る F6 とペインを切り替える既存キーを分ける", () => {
    expect(shortcutForCommand("view.focusDocument")).toBe("F6");
    expect(keymap["Ctrl+Alt+ArrowLeft"]).toBe("view.focusOther");
    expect(keymap["Ctrl+Alt+ArrowRight"]).toBe("view.focusOther");
  });

  it("assigns Ctrl+P and Ctrl+Shift+P without retaining the print conflict", () => {
    expect(keymap["Ctrl+P"]).toBe("quickOpen.open");
    expect(keymap["Ctrl+Shift+P"]).toBe("commandPalette.open");
    expect(Object.values(keymap)).not.toContain("export.print");
    expect(shortcutForCommand("quickOpen.open")).toBe("Ctrl+P");
    expect(isPickerCommand("quickOpen.open")).toBe(true);
    expect(isPickerCommand("commandPalette.open")).toBe(true);
    expect(isPickerCommand("export.print")).toBe(false);
  });

  it("閉じたタブの復元をCtrl+Shift+Tへ割り当てる", () => {
    expect(keymap["Ctrl+Shift+T"]).toBe("tab.reopenClosed");
    expect(shortcutForCommand("tab.reopenClosed")).toBe("Ctrl+Shift+T");
  });

  it("並べ替えは左右の一段移動だけに既定キーを割り当てる", () => {
    expect(shortcutForCommand("tab.moveLeft")).toBe("Ctrl+Shift+PageUp");
    expect(shortcutForCommand("tab.moveRight")).toBe("Ctrl+Shift+PageDown");
    expect(shortcutForCommand("tab.moveToStart")).toBeUndefined();
    expect(shortcutForCommand("tab.moveToEnd")).toBeUndefined();
  });
});
