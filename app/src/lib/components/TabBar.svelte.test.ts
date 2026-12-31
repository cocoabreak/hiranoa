import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu } from "@tauri-apps/api/menu";
import TabBar from "$lib/components/TabBar.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { switchTab } from "$lib/actions/tab-feedback";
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

  describe("切り替え通知", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      workspaceStore.reset();
    });

    function add(id: string, title = id + ".md") {
      tabStore.addOrActivate({ id, path: id + "/" + title, title });
    }

    it("直接操作、開閉、単独、現在位置、範囲外では通知を追加しない", async () => {
      const view = render(TabBar);
      const status = view.getByRole("status");
      switchTab("next");
      add("a");
      switchTab("prev");
      await vi.advanceTimersByTimeAsync(200);
      expect(status.textContent).toBe("");
      add("b");
      switchTab(1);
      switchTab(8);
      await vi.advanceTimersByTimeAsync(200);
      expect(status.textContent).toBe("");
      const button = view.getByRole("button", { name: "a.md" });
      button.focus();
      await fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(200);
      expect(button).toHaveAttribute("aria-current", "page");
      expect(status.textContent).toBe("");
      tabStore.close("a");
      await vi.advanceTimersByTimeAsync(200);
      expect(status.textContent).toBe("");
    });

    it("直接選択した後に以前の通知が残ったり、前のタブで再度読まれたりしない", async () => {
      add("a");
      add("b");
      const view = render(TabBar);
      const status = view.getByRole("status");
      switchTab("next");
      await vi.advanceTimersByTimeAsync(150);
      expect(status.textContent).toBe("a.md, tab 1 of 2.");
      for (const name of ["b.md", "a.md"]) {
        await fireEvent.click(view.getByRole("button", { name }));
        await vi.advanceTimersByTimeAsync(150);
        expect(status.textContent).toBe("");
      }
    });

    it("言語を変えたら確定済み・保留中の通知を消し、次の操作から新しい言語で伝える", async () => {
      add("a");
      add("b");
      const status = render(TabBar).getByRole("status");
      switchTab("next");
      await vi.advanceTimersByTimeAsync(150);
      expect(status.textContent).toBe("a.md, tab 1 of 2.");
      i18n.setLocale("ja");
      await vi.advanceTimersByTimeAsync(200);
      expect(status).toHaveAttribute("lang", "ja");
      expect(status.textContent).toBe("");
      switchTab("prev");
      await vi.advanceTimersByTimeAsync(150);
      expect(status.textContent).toBe("b.md、2件のうち、2番目");
      reorderTab("moveLeft");
      i18n.setLocale("en");
      await vi.advanceTimersByTimeAsync(200);
      expect(status.textContent).toBe("");
    });

    it("同名でも省略せず、ピン留めを含む表示順を伝える", async () => {
      i18n.setLocale("ja");
      const name = "長い文書名".repeat(12) + ".md";
      add("a");
      tabStore.togglePin("a");
      add("b", name);
      add("c", name);
      const status = render(TabBar).getByRole("status");
      switchTab(1);
      await vi.advanceTimersByTimeAsync(150);
      expect(status.textContent).toBe(name + "、3件のうち、2番目");
      switchTab("next");
      await vi.advanceTimersByTimeAsync(150);
      expect(status.textContent).toBe(name + "、3件のうち、3番目");
    });

    it("連続する切り替えと並べ替えを最後の結果にまとめる", async () => {
      add("a");
      add("b");
      add("c");
      const status = render(TabBar).getByRole("status");
      switchTab("next");
      await vi.advanceTimersByTimeAsync(100);
      reorderTab("moveRight");
      await vi.advanceTimersByTimeAsync(100);
      expect(status.textContent).toBe("");
      await vi.advanceTimersByTimeAsync(50);
      expect(status.textContent).toBe("Moved a.md to position 2 of 3.");
      reorderTab("moveLeft");
      switchTab("next");
      await vi.advanceTimersByTimeAsync(100);
      switchTab("next");
      await vi.advanceTimersByTimeAsync(100);
      expect(status.textContent).toBe("");
      await vi.advanceTimersByTimeAsync(50);
      expect(status.textContent).toBe("c.md, tab 3 of 3.");
    });

    it("分割では操作した側だけに通知し、別ペインを経由すると保留を破棄する", async () => {
      const left = workspaceStore.activePaneId;
      const right = workspaceStore.addPane()!;
      add("a");
      add("b");
      const leftStatus = render(TabBar, { paneId: left, split: true }).getByRole("status");
      switchTab("next");
      await vi.advanceTimersByTimeAsync(150);
      expect(leftStatus.textContent).toBe("Left pane, a.md, tab 1 of 2.");
      switchTab("prev");
      workspaceStore.activate(right);
      workspaceStore.activate(left);
      await vi.advanceTimersByTimeAsync(150);
      expect(leftStatus.textContent).toBe("");
      workspaceStore.activate(right);
      add("c");
      add("d");
      i18n.setLocale("ja");
      const view = render(TabBar, { paneId: right, split: true });
      switchTab("next");
      await vi.advanceTimersByTimeAsync(150);
      expect(view.container.querySelector('[role="status"]')?.textContent).toBe(
        "右ペイン、c.md、2件のうち、1番目"
      );
      expect(leftStatus.textContent).toBe("");
      expect(tabStore.forPane(left).activeTabId).toBe("b");
    });

    it("通知待ちにタブを閉じた場合やタブバーの破棄後には読み上げない", async () => {
      add("a");
      add("b");
      add("c");
      const view = render(TabBar);
      const status = view.getByRole("status");
      switchTab("next");
      tabStore.close("a");
      await vi.advanceTimersByTimeAsync(150);
      expect(status.textContent).toBe("");
      switchTab("next");
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    });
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
    expect(buttons[1]).toHaveAccessibleDescription("docs. Parent folder is two.zip / docs/");
  });

  it("同名の組ごとに区別できる階層までさかのぼり、ピン留めと開閉に追随する", async () => {
    i18n.setLocale("ja");
    const title = "README.md";
    tabStore.addOrActivate({ id: "a", path: "D:\\work\\A\\docs\\README.md", title });
    const view = render(TabBar);
    const [a] = view.getAllByRole("button", { name: title });
    expect(a).toHaveAccessibleDescription("D:\\work\\A\\docs\\");
    a.focus();
    tabStore.addOrActivate({ id: "b", path: "D:/work/B/docs/README.md", title }, false);
    tabStore.addOrActivate({ id: "c", path: "D:/work/C/README.md", title }, false);
    await waitFor(() =>
      expect(a).toHaveAccessibleDescription("A/docs。親フォルダーのパスは D:\\work\\A\\docs\\")
    );
    expect(a).toHaveFocus();
    expect(a).toHaveAttribute("aria-current", "page");
    const [, b, c] = view.getAllByRole("button", { name: title });
    expect(b).toHaveAccessibleDescription("B/docs。親フォルダーのパスは D:/work/B/docs/");
    expect(c).toHaveAccessibleDescription("C。親フォルダーのパスは D:/work/C/");
    tabStore.togglePin("b");
    i18n.setLocale("en");
    await waitFor(() =>
      expect(b).toHaveAccessibleDescription("B/docs. Parent folder is D:/work/B/docs/")
    );
    expect(view.getAllByRole("button", { name: title })[0]).toBe(b);
    expect(a).toHaveAccessibleDescription("A/docs. Parent folder is D:\\work\\A\\docs\\");
    tabStore.close("c");
    tabStore.close("a");
    await waitFor(() => expect(b).toHaveAccessibleDescription("D:/work/B/docs/"));
    expect(view.getByRole("status").textContent).toBe("");
  });

  it("表示用のアーカイブ名で区別し、内部キーやHTMLを出さない", () => {
    const title = "README.md";
    for (const zip of ["one.zip", "two<img>.zip"]) {
      tabStore.addOrActivate({
        id: zip,
        path: "internal:" + zip,
        displayPath: `D:/work/${zip} / docs/${title}`,
        title,
      });
    }
    const view = render(TabBar);
    const [a, b] = view.getAllByRole("button", { name: title });
    expect(a).toHaveAccessibleDescription("one.zip/docs. Parent folder is D:/work/one.zip / docs/");
    expect(b).toHaveAccessibleDescription(
      "two<img>.zip/docs. Parent folder is D:/work/two<img>.zip / docs/"
    );
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.textContent).not.toContain("internal:");
  });

  it("左右のペインを分けて照合し、同じ文書が両側にあるだけなら説明を増やさない", () => {
    const left = workspaceStore.activePaneId;
    const right = workspaceStore.addPane()!;
    try {
      const title = "README.md";
      for (const pane of [left, right])
        tabStore.forPane(pane).addOrActivate({ id: pane, path: "D:/work/A/README.md", title });
      tabStore.forPane(right).addOrActivate({ id: "b", path: "D:/work/B/README.md", title });
      const l = render(TabBar, { paneId: left, split: true });
      render(TabBar, { paneId: right, split: true });
      const [a, b, c] = l.getAllByRole("button", { name: title });
      expect(a).toHaveAccessibleDescription("D:/work/A/");
      expect(b).toHaveAccessibleDescription("A. Parent folder is D:/work/A/");
      expect(c).toHaveAccessibleDescription("B. Parent folder is D:/work/B/");
    } finally {
      workspaceStore.reset();
    }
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

  it("分割中の選択変更で列だけを必要な分送り、本文の更新では手動の横位置を保つ", async () => {
    for (const id of ["a", "b"])
      tabStore.addOrActivate({ id, path: "/" + id + ".md", title: id + ".md" });
    const view = render(TabBar, { split: true });
    const a = view.getByRole("button", { name: "a.md" });
    const b = view.getByRole("button", { name: "b.md" });
    const first = a.closest<HTMLElement>("[data-tab-id]")!;
    const second = b.closest<HTMLElement>("[data-tab-id]")!;
    const bar = first.parentElement!;
    Object.defineProperty(bar, "clientWidth", { value: 189 });
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 0, 189, 38));
    for (const [tab, offset] of [
      [first, 0],
      [second, 135],
    ] as const) {
      vi.spyOn(tab, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(50 + offset - bar.scrollLeft, 0, 135, 38)
      );
    }
    bar.scrollLeft = 81;
    second.querySelector<HTMLButtonElement>(".tab-pin")!.focus();
    switchTab("prev");
    await waitFor(() => expect(a).toHaveFocus());
    expect(bar.scrollLeft).toBe(0);
    switchTab("next");
    await waitFor(() => expect(b).toHaveFocus());
    expect(bar.scrollLeft).toBe(81);
    bar.scrollLeft = 12;
    tabStore.updateTab("b", { status: "deleted" });
    await waitFor(() => expect(b.querySelector(".file-icon")).toBeNull());
    expect(bar.scrollLeft).toBe(12);
    await view.rerender({ split: false });
    switchTab("prev");
    await waitFor(() => expect(a).toHaveAttribute("aria-current", "page"));
    expect(bar.scrollLeft).toBe(12);
  });

  describe("タブ名とピン留め・閉じるの境界", () => {
    function renderPair() {
      for (const id of ["a", "b"])
        tabStore.addOrActivate({ id, path: "/" + id + ".md", title: id + ".md" });
      const view = render(TabBar);
      const [name, pin, close] = view.container.querySelectorAll<HTMLButtonElement>(
        '[data-tab-id="a"] button'
      );
      vi.spyOn(name, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 96.5, 38));
      vi.spyOn(pin, "getBoundingClientRect").mockReturnValue(new DOMRect(100.5, 7, 24, 24));
      vi.spyOn(close, "getBoundingClientRect").mockReturnValue(new DOMRect(128.5, 7, 24, 24));
      return { name, pin, close };
    }

    const touch = { pointerId: 4, pointerType: "touch", isPrimary: true, button: 0, clientY: 19 };
    // WebView2 では押下が余白でも、click の座標はボタン内になる。
    function click(button: HTMLElement, x: number) {
      return fireEvent(
        button,
        new PointerEvent("click", { ...touch, bubbles: true, detail: 1, clientX: x })
      );
    }

    it("余白へのタッチから補正された選択・固定・閉じるを抑止する", async () => {
      const { name, pin, close } = renderPair();
      for (const [button, x, adjusted] of [
        [name, 97, 92],
        [pin, 99, 104],
        [pin, 124.5, 120],
        [close, 126, 131],
      ] as const) {
        await fireEvent.pointerDown(button, { ...touch, clientX: x });
        await fireEvent.pointerUp(button, { ...touch, clientX: x });
        await click(button, adjusted);
      }
      expect(tabStore.tabs.map((t) => t.id)).toEqual(["a", "b"]);
      expect(tabStore.tabs[0].pinned).toBeFalsy();
      expect(tabStore.activeTabId).toBe("b");
    });

    it("押下後の中断・領域外での解放・別ボタンへの配送を除き、次のタッチと座標のない操作を受け付ける", async () => {
      const { pin, close } = renderPair();
      const center = { ...touch, clientX: 112 };
      await fireEvent.pointerDown(pin, center);
      await fireEvent.pointerCancel(pin, center);
      await click(pin, 112);
      await fireEvent.pointerDown(pin, center);
      await fireEvent.pointerUp(pin, { ...center, clientY: 32 });
      await click(pin, 112);
      await fireEvent.pointerDown(pin, center);
      await fireEvent.pointerUp(pin, center);
      await click(close, 133);
      expect(close).toBeInTheDocument();
      await fireEvent.pointerDown(pin, center);
      await fireEvent.pointerUp(pin, center);
      await click(pin, 112);
      expect(tabStore.tabs[0].pinned).toBe(true);
      expect(close).not.toBeInTheDocument();
      expect(tabStore.activeTabId).toBe("b");
      await fireEvent.click(pin);
      expect(tabStore.tabs[0].pinned).toBe(false);
      expect(tabStore.activeTabId).toBe("b");
    });
  });

  it("ドラッグに移行しないpointer操作でタブを切り替える", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    tabStore.addOrActivate({ id: "b", path: "/b.md", title: "b.md" });
    const view = render(TabBar);
    const aHandle = view.getByRole("button", { name: "a.md" });
    vi.spyOn(aHandle, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 96, 36));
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
    vi.spyOn(aHandle, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 96, 36));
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
