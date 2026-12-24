import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionRestoreToast from "./SessionRestoreToast.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import { sessionRestorePromptStore as prompt } from "$lib/stores/session-restore-prompt.svelte";
import { restoreSavedTabs, discardSavedTabs } from "$lib/tabs-store";

const isFocused = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ isFocused }) }));
vi.mock("$lib/tabs-store", () => ({ restoreSavedTabs: vi.fn(), discardSavedTabs: vi.fn() }));

describe("起動時の復元案内", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    isFocused.mockResolvedValue(true);
    i18n.setLocale("ja");
    prompt.show();
  });

  afterEach(() => {
    prompt.hide();
    vi.restoreAllMocks();
    vi.resetAllMocks();
    vi.useRealTimers();
  });

  const waitForNotice = () => vi.advanceTimersByTimeAsync(1500);

  it.each(["キー", "ホイール"])(
    "起動処理中に%sで操作したら、案内が出ても遅れて通知しない",
    async (input) => {
      const view = render(SessionRestoreToast, { ready: false });
      if (input === "キー") await fireEvent.keyDown(document.body, { key: "Enter" });
      else await fireEvent.wheel(document.body, { deltaY: 100 });
      expect(document.body).toHaveFocus();
      await view.rerender({ ready: true });
      await waitForNotice();
      expect(screen.getByRole("button", { name: "復元する" })).toBeEnabled();
      expect(screen.getByRole("status").textContent).toBe("");
      expect(isFocused).not.toHaveBeenCalled();
    }
  );

  it("起動引数で文書が開けたら一時的な案内を表示・通知しない", async () => {
    const view = render(SessionRestoreToast, { ready: false });
    const status = screen.getByRole("status");
    expect(screen.queryByRole("button")).toBeNull();
    prompt.hide();
    await view.rerender({ ready: true });
    await waitForNotice();
    expect(status.textContent).toBe("");
    expect(screen.queryByRole("group")).toBeNull();
    expect(isFocused).not.toHaveBeenCalled();
  });

  it("設定の反映後に一度だけ通知し、言語変更で前のメッセージを残さない", async () => {
    const view = render(SessionRestoreToast, { ready: false });
    const status = screen.getByRole("status");
    i18n.setLocale("en");
    await view.rerender({ ready: true });
    const actions = screen.getByRole("group", { name: "Previous session" });
    expect(
      within(actions)
        .getAllByRole("button")
        .map((b) => b.textContent?.trim())
    ).toEqual(["Restore", "Discard"]);
    expect(status.textContent).toBe("");
    await waitForNotice();
    expect(status).toHaveAttribute("lang", "en");
    expect(status).toHaveTextContent("Restore your previous session?");
    expect(document.body).toHaveFocus();
    i18n.setLocale("ja");
    await tick();
    expect(screen.getByRole("group", { name: "前回のセッション" })).toBeVisible();
    expect(status.textContent).toBe("");
    i18n.setLocale("en");
    await waitForNotice();
    expect(status.textContent).toBe("");
  });

  it("起動中に body がフォーカスされても、前面に戻ったときに一度だけ通知する", async () => {
    isFocused.mockResolvedValueOnce(false);
    const view = render(SessionRestoreToast, { ready: false });
    await fireEvent.focusIn(document.body);
    await view.rerender({ ready: true });
    const status = screen.getByRole("status");
    await waitForNotice();
    expect(status.textContent).toBe("");
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await waitForNotice();
    expect(status).toHaveTextContent("前回のセッションを復元しますか？");
    window.dispatchEvent(new Event("focus"));
    await waitForNotice();
    expect(isFocused).toHaveBeenCalledTimes(2);
    expect(document.body).toHaveFocus();
  });

  it.each(["移動", "キー", "ポインター", "非表示", "破棄済みの画面"])(
    "前面の確認中に%sなら割り込まない",
    async (change) => {
      const response = Promise.withResolvers<boolean>();
      isFocused.mockReturnValueOnce(response.promise);
      const view = render(SessionRestoreToast, { ready: true });
      const status = screen.getByRole("status");
      await waitForNotice();
      expect(isFocused).toHaveBeenCalledOnce();
      if (change === "移動") screen.getByRole("button", { name: "復元する" }).focus();
      if (change === "キー") await fireEvent.keyDown(document.body, { key: "Enter" });
      if (change === "ポインター") await fireEvent.pointerDown(document.body);
      if (change === "非表示") prompt.hide();
      if (change === "破棄済みの画面") view.unmount();
      await tick();
      response.resolve(true);
      await waitForNotice();
      expect(status.textContent).toBe("");
      expect(restoreSavedTabs).not.toHaveBeenCalled();
      expect(discardSavedTabs).not.toHaveBeenCalled();
    }
  );

  it.each(["復元する", "破棄する"])(
    "%sを選んだら処理中は両方を無効にし、完了後に閉じる",
    async (name) => {
      const gate = Promise.withResolvers<void>();
      const restore = name === "復元する";
      vi.mocked(restore ? restoreSavedTabs : discardSavedTabs).mockReturnValueOnce(gate.promise);
      render(SessionRestoreToast, { ready: true });
      await fireEvent.click(screen.getByRole("button", { name }));
      for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
      expect(restoreSavedTabs).toHaveBeenCalledTimes(restore ? 1 : 0);
      expect(discardSavedTabs).toHaveBeenCalledTimes(restore ? 0 : 1);
      gate.resolve();
      await waitForNotice();
      expect(screen.queryByRole("group")).toBeNull();
      expect(screen.getByRole("status").textContent).toBe("");
    }
  );
});
