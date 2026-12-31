import { describe, expect, it, vi } from "vitest";
import { focusTrap, leavePanelDrawer } from "./focus-trap";

describe("focusTrap", () => {
  it("単独の一時パネルだけを本文に向けて閉じ、起動元のボタンに戻さない", async () => {
    const opener = document.createElement("button");
    const panel = document.createElement("div");
    panel.tabIndex = -1;
    document.body.append(opener, panel);
    opener.focus();
    const close = vi.fn();
    const drawer = focusTrap(panel, { onEscape: close, panelDrawer: true });
    await Promise.resolve();
    const modal = focusTrap(document.createElement("div"), { onEscape: vi.fn() });
    expect(leavePanelDrawer()).toBe(false);
    expect(close).not.toHaveBeenCalled();
    modal.destroy();
    expect(leavePanelDrawer()).toBe(true);
    expect(close).toHaveBeenCalledOnce();
    drawer.destroy();
    expect(opener).not.toHaveFocus();
    opener.remove();
    panel.remove();
  });

  it("初期フォーカス、Tab循環、Escape、フォーカス復帰を処理する", async () => {
    const opener = document.createElement("button");
    const dialog = document.createElement("div");
    dialog.tabIndex = -1;
    dialog.innerHTML = "<button>first</button><button>last</button>";
    document.body.append(opener, dialog);
    opener.focus();
    const onEscape = vi.fn();
    const action = focusTrap(dialog, { onEscape });
    await Promise.resolve();

    const [first, last] = dialog.querySelectorAll<HTMLButtonElement>("button");
    expect(document.activeElement).toBe(first);
    dialog.focus();
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(last);
    last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(document.activeElement).toBe(first);
    first.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(last);
    last.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onEscape).toHaveBeenCalledOnce();

    const restore = vi.spyOn(opener, "focus");
    action.destroy();
    expect(document.activeElement).toBe(opener);
    expect(restore).toHaveBeenCalledWith({ preventScroll: true });
    restore.mockRestore();
    opener.remove();
    dialog.remove();
  });
});
