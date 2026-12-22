import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Menu } from "@tauri-apps/api/menu";
import TabBar from "$lib/components/TabBar.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { reorderTab } from "$lib/actions/tab-reorder";
import { i18n } from "$lib/i18n/index.svelte";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/api/menu", () => ({
  Menu: {
    new: vi.fn(async (options) => ({ ...options, popup: vi.fn(), close: vi.fn(async () => {}) })),
  },
}));

describe("TabBar", () => {
  beforeEach(() => {
    i18n.setLocale("en");
    for (const tab of [...tabStore.tabs]) {
      if (tab.pinned) tabStore.togglePin(tab.id);
      tabStore.close(tab.id);
    }
    tabStore.clearRecentlyClosed();
    vi.clearAllMocks();
  });

  it("同じ短い名前でも表示用の親パスで区別し、ファイル名を繰り返さない", () => {
    tabStore.addOrActivate({ id: "a", path: "one/README.md", title: "README.md" });
    tabStore.addOrActivate({
      id: "b",
      path: "internal-key",
      displayPath: "two.zip / docs/README.md",
      title: "README.md",
    });
    const view = render(TabBar);
    const buttons = view.getAllByRole("button", { name: "README.md" });
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(["README.md", "README.md"]);
    expect(buttons[0]).toHaveAccessibleDescription("one/");
    expect(buttons[1]).toHaveAccessibleDescription("two.zip / docs/");
  });

  it("分割状態を切り替えても表示中のタブだけを選択状態に保つ", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    tabStore.addOrActivate({ id: "b", path: "/b.md", title: "b.md" });
    const view = render(TabBar);
    const current = () => view.container.querySelectorAll('[aria-current="page"]');
    const selected = view.getByRole("button", { name: "b.md" });
    expect(selected.closest(".split")).toBeNull();
    await view.rerender({ split: true });
    expect(current()).toHaveLength(1);
    expect(current()[0]).toBe(selected);
    expect(selected.closest(".split .active-tab")).not.toBeNull();
    await fireEvent.click(view.getByRole("button", { name: "a.md" }));
    await view.rerender({ split: false });
    expect(current()).toHaveLength(1);
    expect(current()[0]).toBe(view.getByRole("button", { name: "a.md" }));
    expect(view.container.querySelector(".split")).toBeNull();
  });

  it("ドラッグに移行しないpointer操作でタブを切り替える", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    tabStore.addOrActivate({ id: "b", path: "/b.md", title: "b.md" });
    const view = render(TabBar);
    const aHandle = view.getByRole("button", { name: "a.md" });
    const aTab = aHandle.closest("[data-tab-id]") as HTMLElement;
    Object.defineProperty(aTab, "setPointerCapture", { value: vi.fn(), configurable: true });
    Object.defineProperty(aTab, "releasePointerCapture", { value: vi.fn(), configurable: true });

    await fireEvent.pointerDown(aHandle, {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 20,
      clientY: 18,
    });
    await fireEvent.pointerUp(aTab, { pointerId: 1, clientX: 20, clientY: 18 });

    expect(tabStore.activeTabId).toBe("a");
  });

  it("同じグループのタブをドラッグして並べ替える", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    tabStore.addOrActivate({ id: "b", path: "/b.md", title: "b.md" });
    const view = render(TabBar);
    const aHandle = view.getByRole("button", { name: "a.md" });
    const aTab = aHandle.closest("[data-tab-id]") as HTMLElement;
    const bTab = view.getByRole("button", { name: "b.md" }).closest("[data-tab-id]") as HTMLElement;
    Object.defineProperty(aTab, "setPointerCapture", { value: vi.fn(), configurable: true });
    Object.defineProperty(aTab, "releasePointerCapture", { value: vi.fn(), configurable: true });
    vi.spyOn(bTab, "getBoundingClientRect").mockReturnValue({
      left: 100,
      right: 200,
      top: 0,
      bottom: 36,
      width: 100,
      height: 36,
    } as DOMRect);
    Object.defineProperty(document, "elementFromPoint", {
      value: vi.fn(() => bTab),
      configurable: true,
    });

    await fireEvent.pointerDown(aHandle, {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 20,
      clientY: 18,
    });
    await fireEvent.pointerMove(aTab, { pointerId: 1, clientX: 180, clientY: 18 });
    await fireEvent.pointerUp(aTab, { pointerId: 1, clientX: 180, clientY: 18 });

    expect(tabStore.tabs.map((tab) => tab.id)).toEqual(["b", "a"]);
    expect(aTab).not.toHaveAttribute("draggable");
    expect(aTab.setPointerCapture).toHaveBeenCalledWith(1);
  });

  it("右クリックメニューへ対象に応じたタブ操作を表示する", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    tabStore.addOrActivate({ id: "b", path: "/b.md", title: "b.md" });
    const view = render(TabBar);

    await fireEvent.contextMenu(view.getByRole("button", { name: "a.md" }));
    await waitFor(() => expect(Menu.new).toHaveBeenCalled());
    const items = (vi.mocked(Menu.new).mock.calls[0]?.[0]?.items ?? []) as Array<{
      text: string;
    }>;

    expect(items[0]).toMatchObject({ action: expect.any(Function) });
    expect(items.map((item) => item.text)).toEqual([
      "Pin tab",
      "Reorder tabs",
      "Close tab",
      "Close other tabs",
      "Close tabs to the right",
    ]);
    const moves = (items[1] as { text: string; items: { enabled: boolean; action: () => void }[] })
      .items;
    expect(moves.map((move) => move.enabled)).toEqual([false, true, false, true]);
    moves[1].action();
    expect(tabStore.tabs.map((tab) => tab.id)).toEqual(["b", "a"]);
    expect(tabStore.activeTabId).toBe("b");
    await waitFor(() =>
      expect(view.getByRole("status")).toHaveTextContent("Moved a.md to position 2 of 2.")
    );
  });

  it("サブメニューを含むメニューを次の表示時と破棄時に解放する", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    const view = render(TabBar);
    const button = view.getByRole("button", { name: "a.md" });
    await fireEvent.contextMenu(button);
    const first = await vi.mocked(Menu.new).mock.results[0].value;
    expect(first.items[1].enabled).toBe(false);
    expect(first.close).not.toHaveBeenCalled();
    await fireEvent.keyDown(button, { key: "F10", shiftKey: true });
    const second = await vi.mocked(Menu.new).mock.results[1].value;
    expect(first.close).toHaveBeenCalledOnce();
    expect(second.close).not.toHaveBeenCalled();
    view.unmount();
    expect(second.close).toHaveBeenCalledOnce();
  });

  it("Shift+F10 はフォーカス中のタブ名の下にメニューを開き、選択を変えない", async () => {
    for (const id of ["a", "b", "c"])
      tabStore.addOrActivate({ id, path: `/${id}.md`, title: `${id}.md` });
    const view = render(TabBar);
    const button = view.getByRole("button", { name: "b.md" });
    button.focus();
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue({ left: 80, bottom: 40 } as DOMRect);
    await fireEvent.keyDown(button, { key: "F10", shiftKey: true, isComposing: true });
    await fireEvent.keyDown(button, { key: "F10", shiftKey: true, repeat: true });
    expect(Menu.new).not.toHaveBeenCalled();
    await fireEvent.keyDown(button, { key: "F10", shiftKey: true });
    await waitFor(() => expect(Menu.new).toHaveBeenCalledTimes(1));
    const menu = await vi.mocked(Menu.new).mock.results[0].value;
    expect(menu.popup).toHaveBeenCalledWith(expect.objectContaining({ x: 80, y: 40 }));
    menu.items[1].items[2].action();
    expect(tabStore.tabs.map((tab) => tab.id)).toEqual(["b", "a", "c"]);
    expect(tabStore.activeTabId).toBe("c");
    await waitFor(() =>
      expect(view.getByRole("status")).toHaveTextContent("Moved b.md to position 1 of 3.")
    );
    expect(button).toHaveFocus();
  });

  it("連打は最後の位置をグループ内の件数で通知し、端では理由を通知する", async () => {
    i18n.setLocale("ja");
    for (const id of ["a", "b", "c", "d"])
      tabStore.addOrActivate({ id, path: `/${id}.md`, title: `${id}.md` });
    tabStore.togglePin("a");
    const view = render(TabBar);
    const status = view.getByRole("status");
    expect(status).toHaveAttribute("lang", "ja");
    expect(status).toHaveAttribute("aria-atomic", "true");
    vi.useFakeTimers();
    try {
      reorderTab("moveLeft");
      await vi.advanceTimersByTimeAsync(100);
      reorderTab("moveLeft");
      await vi.advanceTimersByTimeAsync(100);
      expect(status.textContent).toBe("");
      await vi.advanceTimersByTimeAsync(100);
      expect(status).toHaveTextContent("d.md、通常タブ3件中1番目に移動しました");
      reorderTab("moveLeft");
      await vi.advanceTimersByTimeAsync(200);
      expect(status).toHaveTextContent("すでに先頭です");
    } finally {
      vi.useRealTimers();
      i18n.setLocale("en");
    }
  });
});
