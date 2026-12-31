import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { tick } from "svelte";
import { mountReadingView } from "./reading-view";
import { focusTrap } from "./focus-trap";
import { settingsFocusTrap } from "./settings-reading-focus";
import { closeSearchAndFocus, focusDocument } from "./document-focus";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { readingPositionStore as store } from "$lib/stores/reading-position.svelte";
import { sessionUiStateStore } from "$lib/stores/session-ui-state.svelte";
import { historyStore } from "$lib/stores/history.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { navigateHistory, historyCandidate } from "./history-actions";
import { tocStore } from "$lib/stores/toc.svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { uiStore } from "$lib/stores/ui.svelte";
import { setupTableScroll, tableView } from "$lib/markdown/table-scroll";
import { scrollToAnchor } from "$lib/markdown/toc-dom";

const cleanups: (() => void)[] = [];
let resized: () => void;
const observe = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  observe.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = observe;
      disconnect() {}
    }
  );
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  workspaceStore.reset();
  sessionUiStateStore.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const savedHeading = { digest: "a".repeat(64), block: 1, tag: "H2", blockY: 24, y: 24 };
function setup(
  loading = false,
  digest?: string,
  imageTarget?: "pending" | "missing" | "loaded",
  initialWidth = 400
) {
  const root = document.createElement("main");
  root.tabIndex = -1;
  root.innerHTML = '<h2 id="start">Start</h2><h2 id="end">End</h2>';
  document.body.append(root);
  const paneId = workspaceStore.activePaneId;
  let valid = true,
    width = initialWidth;
  Object.defineProperties(root, {
    clientWidth: { get: () => width },
    clientHeight: { value: 200 },
    scrollHeight: { value: 2000 },
  });
  root.getBoundingClientRect = () => new DOMRect(0, 0, width, 200);
  const start = root.children[0] as HTMLElement;
  const end = root.children[1] as HTMLElement;
  if (loading) {
    const image = document.createElement("img");
    root.append(image);
    if (imageTarget)
      image.getBoundingClientRect = () => new DOMRect(0, 400 - root.scrollTop, 400, 28);
    sessionUiStateStore.restoreScrollPositions(
      "a",
      { rendered: imageTarget ? 900 : 90 },
      imageTarget
        ? { digest: savedHeading.digest, tag: "IMG", block: 2, blockY: -500, y: 0, ratio: 0.5 }
        : digest
          ? savedHeading
          : undefined
    );
  }
  start.getBoundingClientRect = () => new DOMRect(0, 110 - root.scrollTop, width, 35);
  end.getBoundingClientRect = () => new DOMRect(0, 710 - root.scrollTop, width, 35);
  const jumpTo = (top: number) => {
    end.scrollIntoView = () => {
      root.scrollTop = top;
    };
    store.jump(paneId, end);
  };
  const goTo = (top: number) => {
    root.scrollTop = top;
    root.dispatchEvent(new Event("scroll"));
    root.dispatchEvent(new Event("scrollend"));
  };
  const tab = { id: "a", path: "a.md", title: "a" };
  tabStore.addOrActivate(tab);
  historyStore.record(tab);
  tocStore.setHeadings(
    ["start", "end"].map((referenceId) => ({
      referenceId,
      id: `view-${paneId}-${referenceId}`,
      text: referenceId,
      level: 2,
    }))
  );
  const reminder = vi.fn();
  if (imageTarget === "loaded") root.append(document.createElement("img"));
  const stop = mountReadingView({
    digest,
    paneId,
    root,
    tab,
    revision: 1,
    mode: "rendered",
    outline: [],
    images:
      imageTarget === "loaded"
        ? Promise.resolve()
        : loading && imageTarget !== "missing"
          ? new Promise<void>(() => {})
          : undefined,
    current: () => valid,
    reset: true,
    onHeadingReminder: reminder,
    stopPendingSearch: () => {
      if (searchStore.open) store.active(paneId)?.stopSearchMove("pending");
    },
    onNavigate: vi.fn(),
  });
  cleanups.push(() => {
    stop();
    root.remove();
  });
  vi.advanceTimersByTime(40);
  if (!digest) goTo(90);
  return {
    root,
    paneId,
    end,
    reminder,
    jumpTo,
    goTo,
    replace: () => (valid = false),
    hide: () => (width = 0),
    resize: (value: number) => (width = value),
  };
}

describe("本文の幅と倍率を変えても同じ箇所から読む", () => {
  it.each([false, true])(
    "非表示で開いた分割ペインが初めて表示された時に復元する（保存済み %s）",
    (saved) => {
      workspaceStore.addPane();
      const { root, resize, paneId } = setup(saved, savedHeading.digest, undefined, 0);
      const view = store.active(paneId)!;
      expect(view.presented).toBe(false);
      resize(320);
      resized();
      vi.advanceTimersByTime(2400);
      expect(view.presented).toBe(true);
      expect(root.scrollTop).toBe(saved ? 686 : 0);
    }
  );

  it("文末で上に別の段落が見えていても、目次で選んだ見出しから再開する", async () => {
    const { root, end, paneId, jumpTo, resize } = setup();
    end.getBoundingClientRect = () => new DOMRect(0, 230 - root.scrollTop, 400, 35);
    jumpTo(100);
    root.dispatchEvent(new Event("scrollend"));
    await tick();
    expect(end).toHaveFocus();
    root.focus();
    resize(300);
    end.getBoundingClientRect = () => new DOMRect(0, 660 - root.scrollTop, 300, 35);
    resized();
    expect(root.scrollTop).toBe(530);
    store.active(paneId)!.documentFocus.focus();
    expect(end).toHaveFocus();
  });

  it.each([90, 370, 688])(
    "目次移動中の倍率変更は位置 %i で見出しまで進み、フォーカスと履歴を保つ",
    async (top) => {
      const { root, end, paneId, reminder } = setup();
      const view = store.active(paneId)!;
      const first = root.querySelector("h2")!;
      first.tabIndex = -1;
      first.focus();
      let y = 710;
      end.getBoundingClientRect = () => new DOMRect(0, y - root.scrollTop, 400, 35);
      end.scrollIntoView = vi.fn((options) => {
        root.scrollTop = typeof options === "object" && options.behavior === "instant" ? 690 : top;
      });
      view.jump(end, false);
      view.reflow("zoom");
      expect(root.scrollTop).toBe(690);
      y = 1020;
      root.dispatchEvent(new Event("scrollend"));
      vi.advanceTimersByTime(50);
      expect(root.scrollTop).toBe(1000);
      view.reflow("zoom");
      y = 1250;
      expect(first).toHaveFocus();
      // 次の描画より先に届いた F6 でも、最終倍率の見出しを使う。
      focusDocument();
      expect(end).toHaveFocus();
      expect(root.scrollTop).toBe(1230);
      await vi.advanceTimersByTimeAsync(400);
      expect(reminder).not.toHaveBeenCalled();
      expect(tocStore.activeId).toBe("end");
      expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(1230);
      expect(historyStore.entries).toHaveLength(2);
      await navigateHistory(-1);
      vi.advanceTimersByTime(100);
      expect(root.scrollTop).toBe(90);
      await navigateHistory(1);
      vi.advanceTimersByTime(100);
      expect(root.scrollTop).toBe(1230);
    }
  );

  it("一時表示の目次を開き直して倍率を変えても、F6 までは目次にフォーカスを残す", async () => {
    const { root, end, paneId, jumpTo } = setup();
    jumpTo(370);
    end.scrollIntoView = () => {
      root.scrollTop = 690;
    };
    const panel = document.createElement("div");
    const button = panel.appendChild(document.createElement("button"));
    document.body.append(panel);
    const trap = focusTrap(panel, {
      panelDrawer: true,
      onEscape() {
        trap.destroy();
        panel.remove();
      },
    });
    try {
      button.focus();
      store.active(paneId)!.reflow("zoom");
      end.getBoundingClientRect = () => new DOMRect(0, 1020 - root.scrollTop, 400, 35);
      await vi.advanceTimersByTimeAsync(400);
      expect(button).toHaveFocus();
      expect(root.scrollTop).toBe(1000);
      focusDocument();
      expect(end).toHaveFocus();
    } finally {
      if (panel.isConnected) {
        trap.destroy();
        panel.remove();
      }
    }
  });

  it.each([true, false])(
    "倍率変更の次の描画を待たずに再選択しても補正前の位置を履歴に残さない（同じ見出し %s）",
    async (same) => {
      const { root, end, paneId, jumpTo } = setup();
      const view = store.active(paneId)!;
      jumpTo(370);
      end.scrollIntoView = () => {
        root.scrollTop = 690;
      };
      view.reflow("zoom");
      end.getBoundingClientRect = () => new DOMRect(0, 1020 - root.scrollTop, 400, 35);
      const next = same ? end : root.querySelector("h2")!;
      next.scrollIntoView = () => {
        root.scrollTop = same ? 1000 : 90;
      };
      view.jump(next, false);
      await vi.advanceTimersByTimeAsync(400);
      expect(historyStore.entries).toHaveLength(same ? 2 : 3);
      await navigateHistory(-1);
      vi.advanceTimersByTime(100);
      expect(root.scrollTop).toBe(same ? 90 : 1000);
    }
  );

  it("通常のホイールは目次移動を中断し、Ctrl＋ホイールは最後の選択先を保つ", () => {
    const { root, end, paneId, jumpTo, goTo } = setup();
    const view = store.active(paneId)!;
    jumpTo(290);
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(90);
    view.reflow("zoom");
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(90);
    const first = root.querySelector("h2")!;
    first.scrollIntoView = () => {
      root.scrollTop = 100;
    };
    view.jump(first, false);
    jumpTo(350);
    end.scrollIntoView = () => {
      root.scrollTop = 690;
    };
    root.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true }));
    view.reflow("zoom");
    end.getBoundingClientRect = () => new DOMRect(0, 480 - root.scrollTop, 400, 30);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(460);
    expect(end).not.toHaveFocus();
    expect(tocStore.activeId).toBe("end");
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(530);
    vi.advanceTimersByTime(400);
    expect(root.scrollTop).toBe(530);
  });

  it.each(["layout", "wheel", "pointerdown", "touchstart", "pane", "hidden", "replace"])(
    "%s で進行中の目次を倍率変更として早送りしない",
    (kind) => {
      const { root, paneId, end, jumpTo, replace } = setup();
      const view = store.active(paneId)!;
      jumpTo(320);
      end.scrollIntoView = vi.fn();
      if (kind === "pane") workspaceStore.activate(workspaceStore.addPane()!);
      if (kind === "replace") replace();
      if (kind === "hidden") end.hidden = true;
      if (kind === "wheel" || kind === "pointerdown" || kind === "touchstart")
        root.dispatchEvent(new Event(kind));
      view.reflow(kind === "layout" ? "layout" : "zoom");
      vi.advanceTimersByTime(60);
      expect(end.scrollIntoView).not.toHaveBeenCalled();
      expect(root.scrollTop).toBe(320);
      expect(end).not.toHaveFocus();
    }
  );

  it("目次の到着直後に倍率を変えても最初の F6 で見出し名を補足する", async () => {
    const { root, end, paneId, jumpTo, reminder } = setup();
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    await tick();
    const view = store.active(paneId)!;
    view.reflow();
    end.getBoundingClientRect = () => new DOMRect(0, 990 - root.scrollTop, 400, 35);
    vi.advanceTimersByTime(80);
    root.dispatchEvent(new Event("scroll"));
    view.documentFocus.focus();
    expect(reminder).toHaveBeenCalledWith("end");
  });

  it("スクロールが止まる前の幅変更で前の位置に引き戻さない", () => {
    const { root, resize } = setup();
    root.dispatchEvent(new WheelEvent("wheel"));
    root.scrollTop = 690;
    root.dispatchEvent(new Event("scroll"));
    resize(300);
    resized();
    expect(root.scrollTop).toBe(690);
  });

  it.each(["wheel", "pointerdown", "touchstart"])(
    "幅変更と通知の間に %s で移動したときは新しい場所を優先する",
    (type) => {
      const { root, resize, goTo } = setup();
      resize(300);
      root.dispatchEvent(type === "wheel" ? new WheelEvent(type) : new Event(type));
      goTo(690);
      resized();
      vi.advanceTimersByTime(80);
      expect(root.scrollTop).toBe(690);
    }
  );

  it("幅通知を待たずに F6 が届いても同じ見出しを選ぶ", () => {
    const { root, end, paneId, goTo, resize } = setup();
    goTo(690);
    resize(300);
    end.getBoundingClientRect = () => new DOMRect(0, 1250 - root.scrollTop, 300, 35);
    store.active(paneId)!.documentFocus.focus();
    expect(end).toHaveFocus();
    resized();
    expect(root.scrollTop).toBe(1230);
  });

  it("幅補正中に Tab で次のリンクに進んだ後は画像の完了を待って戻らない", () => {
    const { root, resize, goTo } = setup();
    const img = document.createElement("img");
    Object.defineProperty(img, "complete", { value: false });
    root.append(img);
    goTo(690);
    resize(300);
    resized();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    goTo(1100);
    img.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(2400);
    expect(root.scrollTop).toBe(1100);
  });

  it("画像の取得済みなら次のフレームまで幅補正を残さない", async () => {
    const { root, resize, goTo } = setup(false, undefined, "loaded");
    await Promise.resolve();
    resize(300);
    resized();
    goTo(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(root.scrollTop).toBe(0);
  });

  it("狭幅への切り替え前後で先頭へ移動しても後からスクロールし直さない", () => {
    const { root, resize, goTo } = setup();
    resize(300);
    root.scrollTop = 0;
    resized();
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(0);
    resize(400);
    root.scrollTop = 90;
    resized();
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(90);
    resize(280);
    resized();
    goTo(0);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(0);
  });

  it("倍率変更直後の F6 と PageDown を、補正前の別の段落に渡さない", () => {
    const { root, end, paneId, goTo } = setup();
    goTo(690);
    const view = store.active(paneId)!;
    view.reflow();
    end.getBoundingClientRect = () => new DOMRect(0, 1250 - root.scrollTop, 400, 35);
    view.documentFocus.focus();
    expect(end).toHaveFocus();
    expect(root.scrollTop).toBe(1230);
    view.reflow();
    end.getBoundingClientRect = () => new DOMRect(0, 850 - root.scrollTop, 400, 35);
    end.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    expect(root.scrollTop).toBe(830);
    goTo(1000);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(1000);
  });

  it("単独表示で ResizeObserver より先に届く末尾の scrollend を採用しない", () => {
    const { resize, goTo, root, end } = setup();
    goTo(690);
    resize(640);
    end.getBoundingClientRect = () => new DOMRect(0, 440 - root.scrollTop, 640, 30);
    goTo(500);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(690);
    resized();
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(420);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(420);
    expect(historyStore.entries).toHaveLength(1);
  });

  it("連続する幅・倍率変更では、途中で末尾に収まっても最初の見出しを基準にする", () => {
    const { resize, goTo, root, end, paneId } = setup();
    const view = store.active(paneId)!;
    goTo(690);
    view.reflow();
    let y = 1980;
    end.getBoundingClientRect = () => new DOMRect(0, y - root.scrollTop, 400, 40);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(1800);
    root.dispatchEvent(new Event("scrollend"));
    resize(500);
    resized();
    root.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true }));
    view.reflow();
    y = 910;
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(890);
    expect(historyStore.entries).toHaveLength(1);
  });

  it("検索を閉じたときの画面中央の見出しから F6 で再開し、手動移動後は追わない", () => {
    const { root, end, paneId, resize, goTo } = setup();
    const mark = document.createElement("mark");
    end.append(mark);
    goTo(600);
    const view = store.active(paneId)!;
    view.retainSearchBlock(end, mark);
    mark.remove();
    const control = document.createElement("button");
    document.body.append(control);
    cleanups.push(() => control.remove());
    control.focus();
    resize(300);
    end.getBoundingClientRect = () => new DOMRect(0, 920 - root.scrollTop, 300, 35);
    resized();
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(810);
    expect(control).toHaveFocus();
    view.documentFocus.focus();
    expect(end).toHaveFocus();
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(90);
    resize(400);
    resized();
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(90);
    view.documentFocus.focus();
    expect(root.children[0]).toHaveFocus();
  });

  it("補正中に読み進めると、遅い描画や次の調整で元の位置に引き戻さない", () => {
    const { root, end, paneId, goTo } = setup();
    const view = store.active(paneId)!;
    view.reflow();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    goTo(690);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(690);
    view.reflow();
    end.getBoundingClientRect = () => new DOMRect(0, 900 - root.scrollTop, 400, 35);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(880);
  });
});

describe("配色の変更後に設定から本文へ戻る", () => {
  function open(tag = "p") {
    const root = document.createElement("main");
    root.tabIndex = -1;
    Object.defineProperties(root, {
      clientWidth: { value: 400 },
      clientHeight: { value: 200 },
      scrollHeight: { value: 1000 },
    });
    root.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
    const dialog = document.createElement("div");
    dialog.tabIndex = -1;
    document.body.append(root, dialog);
    const paneId = workspaceStore.activePaneId;
    workspaceStore.setRoot(paneId, root);
    const tab = { id: "a", path: "a.md", title: "a" };
    tabStore.addOrActivate(tab);
    const render = (revision = 1, line = 33) => {
      root.setAttribute("aria-busy", "false");
      root.innerHTML = `<h2 id="morning">朝</h2><${tag} data-source-line="${line}">昼</${tag}>`;
      const target = root.lastElementChild as HTMLElement;
      root.firstElementChild!.getBoundingClientRect = () =>
        new DOMRect(0, 400 - root.scrollTop, 400, 35);
      target.getBoundingClientRect = () => new DOMRect(0, 480 - root.scrollTop, 400, 35);
      const stop = mountReadingView({
        root,
        paneId,
        tab,
        mode: "rendered",
        revision,
        outline: [],
        reset: true,
        digest: savedHeading.digest,
        current: () => true,
        onNavigate: vi.fn(),
      });
      cleanups.push(stop);
      return { target, stop };
    };
    sessionUiStateStore.setScroll(tab.id, "rendered", 400);
    const first = render();
    vi.advanceTimersByTime(60);
    store.active(paneId)!.documentFocus.focus({ block: first.target });
    expect(first.target).toHaveFocus();
    const trap = settingsFocusTrap(dialog, vi.fn(), () => true);
    uiStore.openSettings();
    cleanups.push(() => uiStore.closeSettings());
    dialog.focus();
    first.stop();
    root.replaceChildren();
    root.scrollTop = 0;
    root.setAttribute("aria-busy", "true");
    cleanups.push(() => {
      root.remove();
      dialog.remove();
    });
    return {
      root,
      dialog,
      render,
      async close() {
        uiStore.closeSettings();
        trap.destroy();
        dialog.remove();
        await tick();
      },
    };
  }

  it.each(["p", "pre"])("設定中は背後に移らず、画面上端ではなく元の %s に戻る", async (tag) => {
    const { root, dialog, render, close } = open(tag);
    const { target } = render();
    vi.advanceTimersByTime(60);
    expect(dialog).toHaveFocus();
    expect(root).not.toHaveAttribute("data-reading-focus");
    const focus = vi.spyOn(target, "focus");
    await close();
    expect(target).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(root).toHaveAttribute("data-reading-focus");
    expect(root.scrollTop).toBe(400);
    target.blur();
    expect(target).not.toHaveAttribute("tabindex");
    expect(root).not.toHaveAttribute("data-reading-focus");
  });

  it("描画直後に設定で Esc を押しても仮の縦位置 0 を保存しない", async () => {
    const { root, dialog, render, close } = open();
    expect(sessionUiStateStore.anchor("a")?.block).toBe(0);
    const { target } = render();
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await close();
    vi.advanceTimersByTime(60);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(400);
    expect(root.scrollTop).toBe(400);
    expect(target).toHaveFocus();
  });

  it("先に閉じた場合は位置の復元後に一度だけ戻る", async () => {
    const { close, render } = open();
    await close();
    const { target } = render();
    const focus = vi.spyOn(target, "focus");
    expect(document.body).toHaveFocus();
    vi.advanceTimersByTime(60);
    expect(target).toHaveFocus();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["描画後に閉じる", "Tab"],
    ["描画後に閉じる", "Shift+Tab"],
    ["閉じた後に描画", "Tab"],
    ["閉じた後に描画", "Shift+Tab"],
  ])("%s。位置確定前の %s で本文に戻さず、仮位置を保存しない", async (order, input) => {
    const { root, close, render } = open();
    if (order === "描画後に閉じる") render();
    await close();
    if (order === "閉じた後に描画") render();
    const focus = vi.spyOn(root, "focus");
    const shiftKey = input === "Shift+Tab";
    if (shiftKey)
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Shift", shiftKey, bubbles: true })
      );
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true })
    );
    vi.advanceTimersByTime(60);
    expect(focus).not.toHaveBeenCalled();
    expect(document.body).toHaveFocus();
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(400);
    expect(root.scrollTop).toBe(400);
  });

  it.each(["画面外", "行違い"])("%s なら他の段落を選ばず本文で操作を続ける", async (reason) => {
    const { root, render, close } = open();
    const { target } = render(1, reason === "行違い" ? 34 : 33);
    if (reason === "画面外") target.getBoundingClientRect = () => new DOMRect(0, -50, 400, 35);
    vi.advanceTimersByTime(60);
    await close();
    expect(root).toHaveFocus();
    expect(root.scrollTop).toBe(400);
  });

  function pageDown(options: globalThis.KeyboardEventInit = {}) {
    const key = new KeyboardEvent("keydown", {
      key: "PageDown",
      bubbles: true,
      cancelable: true,
      ...options,
    });
    document.body.dispatchEvent(key);
    return key.defaultPrevented;
  }

  it("配色の再描画中の PageDown は、元の縦位置に戻ってから 1 回だけ進める", async () => {
    const { root, render, close } = open();
    await close();
    expect(pageDown()).toBe(true);
    expect(pageDown({ repeat: true })).toBe(true);
    expect(root.scrollTop).toBe(0);
    const { target } = render();
    vi.advanceTimersByTime(60);
    expect(target).toHaveFocus();
    expect(root.scrollTop).toBe(575);
    expect(pageDown()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(root.scrollTop).toBe(575);
  });

  it("新しい本文ができて位置が戻るまでの PageDown も拾う", async () => {
    const { root, render, close } = open();
    render();
    await close();
    expect(pageDown()).toBe(true);
    vi.advanceTimersByTime(60);
    expect(root.scrollTop).toBe(575);
  });

  it.each([
    { ctrlKey: true, shiftKey: true },
    { altKey: true },
    { metaKey: true },
    { isComposing: true },
  ])("修飾キー付き・変換中の入力をページ送りにしない %o", async (options) => {
    const { root, render, close } = open();
    await close();
    expect(pageDown(options)).toBe(false);
    render();
    vi.advanceTimersByTime(60);
    expect(root.scrollTop).toBe(400);
    expect(document.body).toHaveFocus();
  });

  describe.each([false, true])("PageDown の予約 %s", (queued) => {
    it.each([
      "keydown",
      "pointerdown",
      "wheel",
      "touchstart",
      "blur",
      "別の版",
      "ペイン切替",
      "別の入力欄",
    ])("%s の後は遅れて戻さない", async (reason) => {
      const { root, close, render } = open();
      await close();
      if (queued) expect(pageDown()).toBe(true);
      const field = document.createElement("input");
      document.body.append(field);
      cleanups.push(() => field.remove());
      if (reason === "別の入力欄") field.focus();
      else if (reason === "keydown")
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      else if (reason === "ペイン切替") {
        const original = workspaceStore.activePaneId;
        workspaceStore.activate(workspaceStore.addPane()!);
        workspaceStore.activate(original);
      } else if (reason !== "別の版") window.dispatchEvent(new Event(reason));
      render(reason === "別の版" ? 2 : 1);
      vi.advanceTimersByTime(60);
      expect(root.scrollTop).toBe(400);
      expect(reason === "別の入力欄" ? field : document.body).toHaveFocus();
    });
  });
});

describe("セッションの読書位置", () => {
  it.each([
    { key: "F5" },
    { key: "r", ctrlKey: true },
    { key: "r", metaKey: true },
    { key: "F4", altKey: true },
  ])("復元中の再読み込み・終了で元の位置を保つ %o", (key) => {
    const { paneId } = setup(true, savedHeading.digest);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true }));
    store.active(paneId)?.saveSession?.();
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(90);
    expect(sessionUiStateStore.anchor("a")).toEqual(savedHeading);
  });
  it("取得できない画像の中は仮位置を保存せず、従来の数値に戻る", () => {
    const { root } = setup(true, savedHeading.digest, "missing");
    expect(root.scrollTop).toBe(900);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(900);
  });
  it.each(["timeout", "wheel"])("画像の仮移動後は時間切れだけ数値に戻る %s", (reason) => {
    const { root } = setup(true, savedHeading.digest, "pending");
    expect(root.scrollTop).toBe(398);
    if (reason === "wheel") {
      root.dispatchEvent(new Event("wheel"));
      root.scrollTop = 520;
      root.dispatchEvent(new Event("scroll"));
    }
    vi.advanceTimersByTime(2100);
    const expected = reason === "wheel" ? 520 : 900;
    expect(root.scrollTop).toBe(expected);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(expected);
  });
  it("画像読込中の終了で仮の座標を保存せず、読込後の高さを補正する", () => {
    const { root, end, paneId } = setup(true, savedHeading.digest);
    expect(root.scrollTop).toBe(686);
    store.active(paneId)?.saveSession?.();
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(90);
    expect(sessionUiStateStore.anchor("a")).toEqual(savedHeading);
    end.getBoundingClientRect = () => new DOMRect(0, 810 - root.scrollTop, 400, 32);
    root.querySelector("img")!.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(786);
    expect(document.activeElement).toBe(document.body);
    vi.advanceTimersByTime(2000);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(786);
    expect(sessionUiStateStore.anchor("a")).toMatchObject(savedHeading);
    root.scrollTop = 85;
    store.active(paneId)?.saveSession?.();
    expect(sessionUiStateStore.anchor("a")).toMatchObject({ block: 0, y: 25 });
  });
  it.each(["wheel", "pointerdown", "touchstart", "Tab", "F6", "PageDown"])(
    "%s 後は読み進めた場所を優先する",
    (key) => {
      const { root, end } = setup(true, savedHeading.digest);
      expect(root.scrollTop).toBe(686);
      if (["Tab", "F6", "PageDown"].includes(key))
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      else root.dispatchEvent(new Event(key));
      root.scrollTop = 900;
      root.dispatchEvent(new Event("scroll"));
      end.getBoundingClientRect = () => new DOMRect(0, 810 - root.scrollTop, 400, 32);
      root.querySelector("img")!.dispatchEvent(new Event("load"));
      vi.advanceTimersByTime(2400);
      expect(root.scrollTop).toBe(900);
      expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(900);
      expect(sessionUiStateStore.anchor("a")).toBeUndefined();
    }
  );
  it("内容が変わった場合は数値で復元する", () => {
    expect(setup(true, "b".repeat(64)).root.scrollTop).toBe(90);
  });
});

describe("表示中の本文への直接移動", () => {
  it("操作中のペインだけに移り、閲覧位置と履歴を維持する", () => {
    const { paneId, root, end, goTo } = setup();
    goTo(690);
    const before = historyStore.entries.map((entry) => entry.id);
    const other = workspaceStore.addPane()!;
    workspaceStore.activate(other);
    focusDocument();
    expect(root.contains(document.activeElement)).toBe(false);
    workspaceStore.activate(paneId);
    focusDocument();
    expect(end).toHaveFocus();
    expect(root.scrollTop).toBe(690);
    expect(historyStore.entries.map((entry) => entry.id)).toEqual(before);
  });

  it("検索の終了で本文へ移り、内部から閉じる場合や古いビューでは奪わない", () => {
    const { paneId, root, replace } = setup();
    searchStore.openSearch();
    searchStore.closeSearch();
    expect(root.contains(document.activeElement)).toBe(false);
    searchStore.openSearch();
    closeSearchAndFocus(paneId);
    expect(searchStore.open).toBe(false);
    expect(root.querySelector("h2")).toHaveFocus();
    root.querySelector("h2")!.blur();
    replace();
    focusDocument();
    expect(root.contains(document.activeElement)).toBe(false);
  });

  it("モーダルは閉じず、一時パネルの終了中に切り替わったビューへも移らない", () => {
    const { root, replace } = setup();
    const modal = focusTrap(document.createElement("div"), { onEscape: vi.fn() });
    focusDocument();
    modal.destroy();
    expect(root.contains(document.activeElement)).toBe(false);
    const panel = focusTrap(document.createElement("div"), {
      panelDrawer: true,
      onEscape() {
        panel.destroy();
        replace();
      },
    });
    focusDocument();
    expect(root.contains(document.activeElement)).toBe(false);
  });
});

describe("文書内検索からの復帰", () => {
  it("折りたたみ内の表への移動で必要な幅を測り、横移動だけなら進む先を保つ", () => {
    const { root, paneId, jumpTo } = setup();
    jumpTo(650);
    root.dispatchEvent(new Event("scrollend"));
    void navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(historyCandidate(1)).toBeDefined();
    const before = historyStore.entries.map((entry) => entry.id);
    const view = store.active(paneId)!;
    root.insertAdjacentHTML(
      "beforeend",
      `<details><summary>表</summary>
      <table><tr><td><mark>写真</mark></td></tr></table></details><details><summary>別</summary></details>`
    );
    const [target, other] = root.querySelectorAll("details");
    const tables = setupTableScroll(root, "ja", view.interrupt)!;
    cleanups.push(tables.destroy);
    const area = root.querySelector<HTMLElement>(".table-scroll-area")!;
    const mark = root.querySelector("mark")!;
    Object.defineProperties(area, {
      clientWidth: { get: () => (target.open ? 300 : 0) },
      scrollWidth: { value: 620 },
    });
    area.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100);
    mark.getBoundingClientRect = () =>
      new DOMRect(480 - area.scrollLeft, 80, 80, target.open ? 20 : 0);
    mark.scrollIntoView = vi.fn();
    searchStore.openSearch();
    searchStore.setQuery("写真");
    expect(target.open).toBe(false);
    view.scrollToMatch(mark);
    expect(target.open).toBe(true);
    expect(other.open).toBe(false);
    expect(mark.scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
      inline: "nearest",
    });
    expect(area.scrollLeft).toBe(262);
    expect(historyStore.search?.moved).toBe(false);
    root.querySelector("button")!.click();
    expect(area.scrollLeft).toBe(22);
    expect(historyStore.search).toBeDefined();
    target.open = false;
    vi.advanceTimersByTime(500);
    expect(target.open).toBe(false);
    searchStore.closeSearch();
    expect(historyStore.entries.map((entry) => entry.id)).toEqual(before);
    expect(historyCandidate(1)).toBeDefined();
  });

  it("中央がバーに隠れる場合は、残りの高さに一致を収める", () => {
    const { root, view } = searching();
    root.insertAdjacentHTML(
      "beforeend",
      "<table style='line-height:30px'><tr><td><mark>ABC</mark></td></tr></table>"
    );
    const tables = setupTableScroll(root, "en", view.interrupt)!;
    cleanups.push(tables.destroy);
    const area = root.querySelector<HTMLElement>(".table-scroll-area")!;
    Object.defineProperties(area, { clientWidth: { value: 145 }, scrollWidth: { value: 500 } });
    Object.defineProperty(area.parentElement!, "offsetHeight", { value: 750 });
    const mark = root.querySelector("mark")!;
    mark.getBoundingClientRect = () => new DOMRect(390, 320, 60, 40);
    area.getBoundingClientRect = () => new DOMRect(0, 50, 145, 700);
    mark.scrollIntoView = vi.fn();
    view.scrollToMatch(mark);
    const bar = area.previousElementSibling!;
    Object.defineProperty(bar, "offsetHeight", { value: 100 });
    root.scrollTo = vi.fn();
    view.scrollToMatch(mark);
    // 高さ 200 の下半分に、40 px の一致が 130〜170 px で収まる。
    expect(root.scrollTo).toHaveBeenLastCalledWith({
      top: root.scrollTop + 320 - 130,
      behavior: "smooth",
    });
    searchStore.closeSearch();
  });

  it("最終行でバーが押し上げられたとき、縦中央の一致へは横移動だけで履歴を保つ", () => {
    const { root, view } = searching();
    root.insertAdjacentHTML(
      "beforeend",
      "<table style='line-height:30px'><tr><td>前</td></tr><tr><td><mark>ABC</mark></td></tr></table>"
    );
    const tables = setupTableScroll(root, "en", view.interrupt)!;
    cleanups.push(tables.destroy);
    const mark = root.querySelector("mark")!;
    const table = tableView(mark)!;
    const { viewport, frame } = table;
    Object.defineProperties(viewport, { clientWidth: { value: 145 }, scrollWidth: { value: 500 } });
    frame.getBoundingClientRect = () => new DOMRect(0, -100, 145, 250);
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 145, 150);
    table.table.rows[1].getBoundingClientRect = () => new DOMRect(0, 60, 500, 80);
    table.measure();
    Object.defineProperty(table.controls!.bar, "offsetHeight", { value: 100 });
    // 一致は 80〜120 px。最終行がバーの下端を 60 px まで押し上げている。
    mark.getBoundingClientRect = () => new DOMRect(390 - viewport.scrollLeft, 80, 60, 40);
    mark.scrollIntoView = vi.fn();
    root.scrollTo = vi.fn();
    view.scrollToMatch(mark);
    expect(root.scrollTo).not.toHaveBeenCalled();
    expect(mark.scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
      inline: "nearest",
    });
    expect(viewport.scrollLeft).toBe(307);
    expect(historyStore.search?.moved).toBe(false);
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(1);
  });

  it("表示できない表への検索で折りたたみを元に戻し、移動しない", () => {
    const { root, view } = searching();
    root.insertAdjacentHTML(
      "beforeend",
      `<details open name="n"><summary>前</summary></details>
      <details name="n"><summary>表</summary><table><tr><td><mark>写真</mark></td></tr></table></details>`
    );
    const tables = setupTableScroll(root, "ja", view.interrupt)!;
    cleanups.push(tables.destroy);
    const mark = root.querySelector("mark")!;
    mark.scrollIntoView = vi.fn();
    view.scrollToMatch(mark);
    expect(mark.scrollIntoView).not.toHaveBeenCalled();
    expect([...root.querySelectorAll("details")].map((el) => el.open)).toEqual([true, false]);
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(1);
  });

  function searching() {
    const ui = setup();
    const view = store.active(ui.paneId)!;
    const hit = (top: number) => {
      ui.end.scrollIntoView = () => {
        ui.root.scrollTop = top;
      };
      view.scrollToMatch(ui.end);
      ui.root.dispatchEvent(new Event("scrollend"));
    };
    searchStore.openSearch();
    return { ...ui, view, hit };
  }

  it("再入力・再フォーカス・複数の一致を一つにまとめ、離れる直前の行に進める", () => {
    const { root, hit, goTo } = searching();
    hit(320);
    searchStore.setQuery("word");
    searchStore.openSearch();
    hit(690);
    expect(historyStore.entries).toHaveLength(1);
    expect(historyCandidate(-1)?.location?.position.top).toBe(90);
    searchStore.closeSearch();
    expect(root.scrollTop).toBe(690);
    goTo(720);
    void navigateHistory(-1);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(90);
    expect(root).toHaveFocus();
    void navigateHistory(1);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(720);
    expect(historyStore.entries).toHaveLength(2);
    expect(searchStore.open).toBe(false);
  });

  it("検索中に候補がない方向では何も変えず、移動後は1回の戻るで閉じて復帰する", () => {
    const { root, hit } = searching();
    void navigateHistory(-1);
    expect(searchStore.open).toBe(true);
    hit(690);
    void navigateHistory(1);
    expect(searchStore.open).toBe(true);
    void navigateHistory(-1);
    vi.advanceTimersByTime(80);
    expect(searchStore.open).toBe(false);
    expect(root.scrollTop).toBe(90);
    expect(historyCandidate(1)?.location?.position.top).toBe(690);
  });

  it("検索前の「進む」を開いたまま使い、元の検索先にも再度戻れる", () => {
    const { root, hit, jumpTo } = searching();
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    void navigateHistory(-1);
    vi.advanceTimersByTime(80);
    searchStore.openSearch();
    hit(350);
    expect(historyCandidate(1)?.location?.position.top).toBe(690);
    void navigateHistory(1);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(690);
    expect(historyCandidate(-1)?.location?.position.top).toBe(350);
    expect(historyStore.entries).toHaveLength(3);
  });

  it("候補が0件のままの手動操作や、元の位置に戻った検索は履歴を増やさない", () => {
    const { root, hit, goTo } = searching();
    searchStore.setQuery("nothing");
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(190);
    searchStore.closeSearch();
    expect(historyStore.current.positions.rendered?.position.top).toBe(190);
    searchStore.openSearch();
    hit(690);
    goTo(190);
    expect(historyCandidate(-1)).toBeUndefined();
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(1);
  });

  it.each(["invalid", "timeout", "failure"] as const)(
    "検索エラー %s の前に実移動があった場合だけ起点を残す",
    (error) => {
      const { hit } = searching();
      searchStore.setResult(0, error);
      searchStore.closeSearch();
      expect(historyStore.entries).toHaveLength(1);
      searchStore.openSearch();
      hit(690);
      searchStore.setResult(0, error);
      searchStore.closeSearch();
      expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([
        90, 690,
      ]);
    }
  );

  it("途中で移動してから該当なしになっても、最初の起点を失わない", () => {
    const { hit } = searching();
    hit(690);
    searchStore.setQuery("none");
    searchStore.setResult(0, null);
    searchStore.closeSearch();
    expect(historyCandidate(-1)?.location?.position.top).toBe(90);
    expect(historyStore.current.positions.rendered?.position.top).toBe(690);
  });

  it("手動で中断する直前の実移動だけを観測し、移動前の中断は追加しない", () => {
    const { root, view, end, goTo } = searching();
    end.scrollIntoView = vi.fn();
    view.scrollToMatch(end);
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(230);
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(1);
    searchStore.openSearch();
    view.scrollToMatch(end);
    root.scrollTop = 450;
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(500);
    searchStore.closeSearch();
    expect(historyCandidate(-1)?.location?.position.top).toBe(230);
    expect(historyStore.current.positions.rendered?.position.top).toBe(500);
  });

  it("前の停止通知が遅れても次の移動を検出し、停止後の手動操作を区別する", () => {
    const { root, view, end, goTo } = searching();
    end.scrollIntoView = vi.fn();
    view.scrollToMatch(end);
    root.dispatchEvent(new Event("scrollend"));
    vi.advanceTimersByTime(260);
    goTo(150);
    expect(historyStore.search?.moved).toBe(false);
    view.scrollToMatch(end);
    root.dispatchEvent(new Event("scrollend"));
    vi.advanceTimersByTime(70);
    root.scrollTop = 420;
    root.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(160);
    expect(historyCandidate(-1)?.location?.position.top).toBe(90);
    searchStore.closeSearch();
    expect(historyStore.current.positions.rendered?.position.top).toBe(420);
  });

  it("同じタブの再選択は継続し、表示モードを替える前に元の表示の訪問を確定する", () => {
    const { hit } = searching();
    hit(330);
    tabStore.setActive("a");
    expect(historyStore.search?.moved).toBe(true);
    tabStore.updateTab("a", { viewMode: "source" });
    expect(historyStore.search).toBeUndefined();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([90, 330]);
    expect(historyCandidate(-1)).toBeUndefined();
    tabStore.updateTab("a", { viewMode: "rendered" });
    expect(historyCandidate(-1)?.location?.position.top).toBe(90);
  });

  it("リンク・注釈への明示移動で検索だけを確定し、次の候補の起点を取り直す", () => {
    const { paneId, hit, goTo } = searching();
    hit(340);
    store.interrupt(paneId);
    goTo(530);
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([90, 530]);
    searchStore.setResult(2, null);
    searchStore.next();
    hit(710);
    searchStore.closeSearch();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([
      90, 530, 710,
    ]);
  });

  it("非表示の目次項目へ移動できなくても進行中の検索を区切らない", () => {
    const { end, hit, view } = searching();
    hit(240);
    end.hidden = true;
    expect(view.jump(end, false)).toBe(false);
    expect(historyStore.entries).toHaveLength(1);
    end.hidden = false;
    hit(690);
    searchStore.closeSearch();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([90, 690]);
  });

  it("検索に続く目次ジャンプでは検索先を一つ残して分岐する", () => {
    const { root, hit, jumpTo } = searching();
    hit(240);
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    searchStore.closeSearch();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([
      90, 240, 690,
    ]);
  });

  it("閉じると元の文末に収まるときは候補にも現れない", () => {
    const { root, goTo } = setup();
    const panel = document.createElement("div");
    panel.className = "find-panel";
    panel.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
    root.before(panel);
    cleanups.push(() => panel.remove());
    goTo(1600);
    searchStore.openSearch();
    const view = store.active(workspaceStore.activePaneId)!;
    panel.scrollIntoView = () => goTo(1800);
    view.scrollToMatch(panel);
    expect(historyStore.search?.moved).toBe(true);
    expect(historyCandidate(-1)).toBeUndefined();
    panel.remove();
    goTo(1600);
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(1);
  });
});

describe("移動先の手前にある Mermaid 図の遅延描画", () => {
  function documentWithDiagram() {
    const ui = setup();
    const { root, paneId, end } = ui;
    const diagram = document.createElement("div");
    diagram.className = "viewer-plugin--mermaid mermaid-pending";
    end.before(diagram);
    let offset = 0;
    end.getBoundingClientRect = () => new DOMRect(0, 710 + offset - root.scrollTop, 100, 35);
    const scroll = vi.fn((options?: Parameters<HTMLElement["scrollIntoView"]>[0]) => {
      if (typeof options === "object" && options.behavior === "instant")
        root.scrollTop = (options.block === "center" ? 630 : 690) + offset;
    });
    end.scrollIntoView = scroll;
    const render = (height = 892) => {
      offset = height;
      diagram.className = "viewer-plugin--mermaid mermaid-rendered";
    };
    const view = store.active(paneId)!;
    const link = () => {
      store.interrupt(paneId);
      scrollToAnchor(root, "end", view.trackAnchor);
    };
    return { ...ui, diagram, scroll, render, view, link };
  }

  it("目次は停止時に補正してから見出しと履歴を確定する", async () => {
    const { root, end, view, goTo, render, scroll, reminder } = documentWithDiagram();
    view.jump(end, false);
    render();
    goTo(690);
    await tick();
    expect(scroll).toHaveBeenLastCalledWith({ behavior: "instant" });
    expect(root.scrollTop).toBe(1582);
    expect(end).toHaveFocus();
    // WebView2 は補正前の scrollend の次のフレームでもう一度通知する。
    goTo(1582);
    focusDocument();
    expect(end).toHaveFocus();
    expect(reminder).toHaveBeenCalledExactlyOnceWith("end");
    expect(historyStore.entries).toHaveLength(2);
    await navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(90);
    await navigateHistory(1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(1582);
  });

  it("検索は一致を中央に戻し、入力中のフォーカスと一度の往復を守る", async () => {
    const { root, end, view, goTo, render, scroll } = documentWithDiagram();
    searchStore.openSearch();
    root.focus();
    view.scrollToMatch(end);
    render();
    goTo(630);
    expect(scroll).toHaveBeenLastCalledWith({ behavior: "instant", block: "center" });
    expect(root).toHaveFocus();
    expect(root.scrollTop).toBe(1522);
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(2);
    await navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(90);
    await navigateHistory(1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(1522);
  });

  it("移動中の F6 の次のフレームでブラウザーが補った図の高さを維持する", async () => {
    const { root, end, view, goTo, render, scroll } = documentWithDiagram();
    view.jump(end, false);
    focusDocument();
    expect(root.scrollTop).toBe(690);
    render();
    goTo(1582);
    await vi.advanceTimersByTimeAsync(40);
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(root.scrollTop).toBe(1582);
    expect(end).toHaveFocus();
  });

  it("図の直下で描画後の丸め差があっても最初の F6 だけ見出し名を補足する", async () => {
    const { end, view, render, goTo, reminder } = documentWithDiagram();
    view.jump(end, false);
    goTo(690);
    await tick();
    // 実機での本文上端からの距離は 23.90625 → 23.890625 px。
    render(891.984375);
    goTo(1582);
    await vi.advanceTimersByTimeAsync(40);
    focusDocument();
    focusDocument();
    expect(reminder).toHaveBeenCalledExactlyOnceWith("end");
  });

  it("2 枚目の図で自動補正した見出しも F6 の補足を保つ", async () => {
    const { end, view, diagram, render, goTo, reminder, root } = documentWithDiagram();
    const next = diagram.cloneNode() as HTMLElement;
    end.before(next);
    view.jump(end, false);
    render(100);
    goTo(690);
    await tick();
    expect(end.getBoundingClientRect().top).toBe(120);
    render(892);
    next.classList.replace("mermaid-pending", "mermaid-rendered");
    await vi.advanceTimersByTimeAsync(40);
    expect(root.scrollTop).toBe(1582);
    goTo(1582);
    focusDocument();
    expect(reminder).toHaveBeenCalledExactlyOnceWith("end");
  });

  it.each([
    { key: "F6", long: false, growth: 892, expected: 1522 },
    { key: "Esc", long: false, growth: 892, expected: 1522 },
    { key: "Esc", long: true, growth: 892, expected: 1522 },
    { key: "Esc", long: true, growth: 40, expected: 630 },
  ])(
    "検索の到着後に読み始めた行の表示位置を確認する %o",
    async ({ key, long, growth, expected }) => {
      const { root, end, view, goTo, render, scroll, paneId } = documentWithDiagram();
      const mark = document.createElement("mark");
      end.append(mark);
      mark.scrollIntoView = scroll;
      mark.getBoundingClientRect = end.getBoundingClientRect;
      if (long)
        end.getBoundingClientRect = () =>
          new DOMRect(0, mark.getBoundingClientRect().top - 900, 100, 1300);
      mark.getClientRects = () =>
        Object.assign([mark.getBoundingClientRect()], { item: mark.getBoundingClientRect });
      root.scrollTo = (options) => {
        if (typeof options === "object") root.scrollTop = options.top ?? root.scrollTop;
      };
      searchStore.openSearch();
      view.documentFocus.remember(() => mark);
      view.scrollToMatch(mark);
      goTo(630);
      if (key === "Esc") {
        closeSearchAndFocus(paneId);
        mark.remove();
      } else focusDocument();
      expect(end).toHaveFocus();
      render(growth);
      await vi.advanceTimersByTimeAsync(40);
      expect(root.scrollTop).toBe(expected);
      expect(end).toHaveFocus();
      if (key === "F6") searchStore.closeSearch();
      expect(historyStore.entries).toHaveLength(2);
    }
  );

  it("未描画の図が大量にあるときは停止時だけ補正する", async () => {
    const { diagram, end, link, scroll, goTo, render, root } = documentWithDiagram();
    for (let i = 0; i < 64; i++) end.before(diagram.cloneNode());
    link();
    render(400);
    goTo(690);
    expect(root.scrollTop).toBe(1090);
    render(892);
    diagram.nextElementSibling?.classList.replace("mermaid-pending", "mermaid-rendered");
    await vi.advanceTimersByTimeAsync(40);
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("アンカーの停止通知が来ない場合にも補正し、履歴を増やさない", () => {
    const { root, render, link, scroll } = documentWithDiagram();
    link();
    render();
    root.scrollTop = 690;
    root.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(300);
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(root.scrollTop).toBe(1582);
    expect(historyStore.entries).toHaveLength(1);
  });

  it.each(["目次", "検索", "リンク"])(
    "到着後に描画が終わっても再通知や履歴追加をしない（%s）",
    async (route) => {
      const { end, root, view, diagram, scroll, render, goTo, link } = documentWithDiagram();
      const focus = vi.spyOn(end, "focus");
      diagram.classList.replace("mermaid-pending", "mermaid-processing");
      if (route === "目次") view.jump(end, false);
      else if (route === "検索") {
        searchStore.openSearch();
        view.scrollToMatch(end);
      } else link();
      goTo(690);
      await tick();
      expect(scroll).toHaveBeenCalledTimes(1);
      render();
      await vi.advanceTimersByTimeAsync(40);
      expect(root.scrollTop).toBe(route === "検索" ? 1522 : 1582);
      expect(scroll).toHaveBeenCalledTimes(2);
      expect(focus).toHaveBeenCalledTimes(route === "目次" ? 1 : 0);
      if (route === "検索") searchStore.closeSearch();
      expect(historyStore.entries).toHaveLength(route === "リンク" ? 1 : 2);
    }
  );

  it.each(["小さな図", "ブラウザー補正", "後方の図", "描画済み"])(
    "不要な再移動を避ける（%s）",
    async (kind) => {
      const { goTo, render, scroll, link, root, diagram } = documentWithDiagram();
      if (kind === "後方の図") root.append(diagram);
      if (kind === "描画済み") render();
      link();
      goTo(690);
      render(kind === "小さな図" ? 100 : 892);
      if (kind === "ブラウザー補正") goTo(1582);
      await vi.advanceTimersByTimeAsync(50);
      expect(scroll).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    "PageDown",
    "wheel",
    "touchstart",
    "pointerdown",
    "Tab",
    "新しい選択",
    "履歴",
    "差し替え",
    "ペイン",
    "期限",
  ])("到着後の %s を優先して古い選択先へ戻さない", async (reason) => {
    const { root, view, end, render, goTo, scroll, replace } = documentWithDiagram();
    view.jump(end, false);
    goTo(690);
    await tick();
    if (reason === "差し替え") replace();
    else if (reason === "ペイン") workspaceStore.activate(workspaceStore.addPane()!);
    else if (reason === "期限") await vi.advanceTimersByTimeAsync(2100);
    else if (reason === "新しい選択") {
      const first = root.querySelector("h2")!;
      first.scrollIntoView = vi.fn();
      view.jump(first, false);
    } else if (reason === "履歴") await navigateHistory(-1);
    else if (reason === "Tab" || reason === "PageDown")
      end.dispatchEvent(new KeyboardEvent("keydown", { key: reason, bubbles: true }));
    else root.dispatchEvent(new Event(reason));
    render();
    await vi.advanceTimersByTimeAsync(50);
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});

describe("目次の明示選択とフォーカス", () => {
  it.each(["移動中", "到着後"])(
    "%sにパレットを開いても選んだ見出しを優先し、手動移動で解除する",
    async (when) => {
      const { root, end, jumpTo, goTo, reminder } = setup();
      end.getBoundingClientRect = () => new DOMRect(0, 145, 380, 35);
      jumpTo(95);
      if (when === "移動中")
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
      goTo(95);
      await tick();
      if (when === "到着後") {
        expect(end).toHaveFocus();
        end.blur();
      } else expect(end).not.toHaveFocus();
      focusDocument();
      focusDocument();
      expect(reminder).not.toHaveBeenCalled();
      expect(end).toHaveFocus();
      expect(root).toHaveAttribute("data-reading-focus");
      expect(root.scrollTop).toBe(95);
      root.dispatchEvent(new WheelEvent("wheel"));
      end.blur();
      focusDocument();
      expect(root.querySelector("#start")).toHaveFocus();
    }
  );

  it("到着後の F6 は見出しを選び直さず、ページ送り後も本文の目印を保つ", async () => {
    const { root, end, jumpTo, goTo, reminder } = setup();
    const focus = vi.spyOn(end, "focus");
    jumpTo(690);
    goTo(690);
    await tick();
    expect(end).toHaveFocus();
    expect(root).not.toHaveAttribute("data-reading-focus");
    expect(reminder).not.toHaveBeenCalled();
    focusDocument();
    focusDocument();
    expect(reminder).toHaveBeenCalledExactlyOnceWith("end");
    expect(root).toHaveAttribute("data-reading-focus");
    expect(root.scrollTop).toBe(690);
    expect(historyStore.entries).toHaveLength(2);
    end.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    goTo(880);
    expect(reminder.mock.calls).toEqual([["end"], [null]]);
    expect(root).toHaveAttribute("data-reading-focus");
    expect(end).toHaveFocus();
    expect(focus).toHaveBeenCalledTimes(1);
    workspaceStore.activate(workspaceStore.addPane()!);
    expect(root).not.toHaveAttribute("data-reading-focus");
  });

  it.each(["scroll", "wheel", "pane", "leave", "search", "replace"])(
    "到着後に %s があれば同じ見出しが見えていても補足しない",
    async (action) => {
      const { root, end, paneId, jumpTo, goTo, reminder, replace } = setup();
      jumpTo(690);
      goTo(690);
      await tick();
      expect(end).toHaveFocus();
      if (action === "scroll") goTo(692);
      if (action === "wheel") root.dispatchEvent(new WheelEvent("wheel"));
      if (action === "pane") {
        workspaceStore.activate(workspaceStore.addPane()!);
        workspaceStore.activate(paneId);
      }
      if (action === "leave") store.active(paneId)!.leave();
      if (action === "search") searchStore.openSearch();
      if (action === "replace") replace();
      focusDocument();
      expect(reminder).not.toHaveBeenCalled();
    }
  );

  it("フォーカスを離れると通知を消し、同じ見出しを再選択したら再び聞き直せる", async () => {
    const { end, jumpTo, goTo, reminder } = setup();
    jumpTo(690);
    goTo(690);
    await tick();
    focusDocument();
    end.blur();
    expect(reminder.mock.calls).toEqual([["end"], [null]]);
    jumpTo(690);
    await vi.advanceTimersByTimeAsync(300);
    expect(end).toHaveFocus();
    focusDocument();
    expect(reminder.mock.calls).toEqual([["end"], [null], ["end"]]);
  });

  it.each([90, 370, 688])("移動中の F6 は位置 %i から選択した見出しへ一度で移る", async (top) => {
    const { root, end, paneId, reminder } = setup();
    const heading = vi.spyOn(end, "focus");
    end.scrollIntoView = vi.fn((options) => {
      root.scrollTop = typeof options === "object" && options.behavior === "instant" ? 690 : top;
    });
    const previous = root.querySelector("h2")!;
    previous.tabIndex = -1;
    previous.focus();
    store.jump(paneId, end);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "F6" }));
    focusDocument();
    expect(root.scrollTop).toBe(690);
    expect(end).toHaveFocus();
    expect(root).toHaveAttribute("data-reading-focus");
    expect(tocStore.activeId).toBe("end");
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(690);
    focusDocument();
    root.dispatchEvent(new Event("scrollend"));
    await vi.advanceTimersByTimeAsync(400);
    expect(heading).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(reminder).not.toHaveBeenCalled();
    expect(historyStore.entries).toHaveLength(2);
    await navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(90);
    expect(historyCandidate(-1)).toBeUndefined();
    await navigateHistory(1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(690);
  });

  it.each(["scrollend", "PageDown", "wheel", "Tab", "pane", "replace"])(
    "F6 直後の描画では残ったスクロールだけを補正する（%s）",
    (next) => {
      const { root, end, jumpTo, paneId, replace, goTo } = setup();
      jumpTo(360);
      const focus = vi.spyOn(end, "focus");
      end.scrollIntoView = () => {
        root.scrollTop = 690;
      };
      focusDocument();
      expect(root.scrollTop).toBe(690);
      if (next === "PageDown") root.dispatchEvent(new KeyboardEvent("keydown", { key: next }));
      if (next === "wheel") root.dispatchEvent(new WheelEvent("wheel"));
      if (next === "Tab") {
        const link = document.createElement("a");
        link.href = "#next";
        root.append(link);
        end.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        link.focus();
      }
      if (next === "pane") {
        workspaceStore.activate(workspaceStore.addPane()!);
        workspaceStore.activate(paneId);
      }
      if (next === "replace") replace();
      goTo(825);
      vi.advanceTimersByTime(50);
      expect(root.scrollTop).toBe(next === "scrollend" ? 690 : 825);
      expect(focus).toHaveBeenCalledTimes(1);
      if (next === "scrollend") {
        expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(690);
        expect(historyStore.entries).toHaveLength(2);
        expect(historyStore.entries[1].positions.rendered?.position.top).toBe(690);
      }
    }
  );

  it("一時目次での連続選択は最後の見出しに到着し、設定を閉じてもそこに戻る", async () => {
    const { root, end, paneId, jumpTo } = setup();
    jumpTo(300);
    const next = document.createElement("h2");
    next.id = "next";
    next.getBoundingClientRect = () => new DOMRect(0, 1210 - root.scrollTop, 390, 35);
    next.scrollIntoView = (options) => {
      if (typeof options === "object" && options.behavior === "instant") root.scrollTop = 1190;
    };
    root.append(next);
    end.tabIndex = -1;
    end.focus();
    store.jump(paneId, next, true);
    // 2 回目の移動が始まる前に、1 回目の終了通知だけが届く。
    root.dispatchEvent(new Event("scrollend"));
    expect(root.scrollTop).toBe(300);
    expect(historyStore.entries).toHaveLength(1);
    focusDocument();
    expect(next).toHaveFocus();
    const dialog = document.createElement("div");
    dialog.tabIndex = -1;
    document.body.append(dialog);
    const trap = focusTrap(dialog, { onEscape: vi.fn() });
    try {
      dialog.focus();
      expect(root).not.toHaveAttribute("data-reading-focus");
      root.dispatchEvent(new Event("scrollend"));
      await vi.advanceTimersByTimeAsync(400);
      expect(dialog).toHaveFocus();
    } finally {
      trap.destroy();
      dialog.remove();
    }
    expect(next).toHaveFocus();
    expect(root).toHaveAttribute("data-reading-focus");
    expect(historyStore.entries).toHaveLength(2);
    expect(historyCandidate(-1)?.location?.position.top).toBe(90);
  });

  it("検索を閉じても目次を早送りせず、続く F6 で選択先へ移る", () => {
    const { root, end, paneId, jumpTo } = setup();
    searchStore.openSearch();
    jumpTo(105);
    end.scrollIntoView = vi.fn(() => {
      root.scrollTop = 690;
    });
    closeSearchAndFocus(paneId);
    expect(root.scrollTop).toBe(105);
    expect(end.scrollIntoView).not.toHaveBeenCalled();
    focusDocument();
    expect(end).toHaveFocus();
  });

  it("表内の見出しは操作バーの下へ即時移動し、表の横位置を保つ", () => {
    const { root, paneId, end } = setup();
    root.insertAdjacentHTML("beforeend", "<table><tr><td></td></tr></table>");
    root.querySelector("td")!.append(end);
    const tables = setupTableScroll(root, "ja", store.active(paneId)!.interrupt)!;
    cleanups.push(tables.destroy);
    const table = tableView(end)!;
    Object.defineProperties(table.viewport, {
      clientWidth: { value: 200 },
      scrollWidth: { value: 520 },
    });
    table.viewport.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
    table.frame.getBoundingClientRect = () => new DOMRect(0, 0, 200, 1300);
    table.measure();
    Object.defineProperty(table.controls!.bar, "offsetHeight", { value: 40 });
    end.getBoundingClientRect = () =>
      new DOMRect(390 - table.viewport.scrollLeft, 710 - root.scrollTop, 48, 20);
    root.scrollTo = (opts) => {
      if (typeof opts === "object" && opts.behavior === "instant")
        root.scrollTop = opts.top ?? root.scrollTop;
    };
    store.jump(paneId, end);
    const left = table.viewport.scrollLeft;
    expect(left).toBeGreaterThan(0);
    focusDocument();
    expect(end).toHaveFocus();
    expect(table.viewport.scrollLeft).toBe(left);
    expect(end.getBoundingClientRect().top).toBe(44);
  });

  it.each(["wheel", "PageDown", "pane", "hidden", "transparent", "removed", "replace"])(
    "%s の後の F6 で古い目次移動を再開しない",
    async (kind) => {
      const { root, end, paneId, jumpTo, replace } = setup();
      jumpTo(105);
      end.scrollIntoView = vi.fn();
      if (kind === "wheel") root.dispatchEvent(new WheelEvent("wheel"));
      if (kind === "PageDown") root.dispatchEvent(new KeyboardEvent("keydown", { key: kind }));
      if (kind === "pane") {
        workspaceStore.activate(workspaceStore.addPane()!);
        workspaceStore.activate(paneId);
      }
      if (kind === "hidden") end.hidden = true;
      if (kind === "transparent") {
        end.style.opacity = "0";
        end.checkVisibility = (options) => !options?.opacityProperty;
      }
      if (kind === "removed") end.remove();
      if (kind === "replace") replace();
      focusDocument();
      await vi.advanceTimersByTimeAsync(400);
      expect(end.scrollIntoView).not.toHaveBeenCalled();
      expect(root.scrollTop).toBe(105);
      if (kind === "replace") expect(root.contains(document.activeElement)).toBe(false);
      else expect(root.querySelector("h2")).toHaveFocus();
    }
  );

  it("到着してから見出しに1回だけ渡し、次の移動で仮の tabindex を外す", async () => {
    const { root, end, jumpTo } = setup();
    const focus = vi.spyOn(end, "focus");
    root.focus();
    jumpTo(690);
    expect(root).toHaveFocus();
    root.dispatchEvent(new Event("scrollend"));
    tocStore.setActiveId("start");
    await tick();
    expect(end).toHaveFocus();
    expect(end).toHaveAttribute("tabindex", "-1");
    expect(tocStore.activeId).toBe("end");
    root.dispatchEvent(new Event("scrollend"));
    await tick();
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    root.focus();
    expect(end).not.toHaveAttribute("tabindex");
    jumpTo(690);
    await vi.advanceTimersByTimeAsync(300);
    expect(end).toHaveFocus();
  });

  it.each(["wheel", "focus", "replace", "invisible", "keypress"])(
    "移動中の %s で読み上げ位置の変更を取り消す",
    async (kind) => {
      const { root, end, jumpTo, replace, hide } = setup();
      jumpTo(690);
      if (kind === "wheel") root.dispatchEvent(new WheelEvent("wheel"));
      if (kind === "focus") root.focus();
      if (kind === "replace") replace();
      if (kind === "invisible") hide();
      if (kind === "keypress") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
      root.dispatchEvent(new Event("scrollend"));
      await vi.advanceTimersByTimeAsync(300);
      expect(end).not.toHaveFocus();
      expect(end).not.toHaveAttribute("tabindex");
    }
  );

  it("入れ子の折りたたみは対象の祖先だけを開き、隠された選択先は履歴を変えない", async () => {
    const { root, end, paneId, jumpTo } = setup();
    const parent = document.createElement("details");
    const inner = document.createElement("details");
    const other = document.createElement("details");
    inner.append(end);
    parent.append(inner);
    root.append(parent, other);
    end.hidden = true;
    expect(store.jump(paneId, end)).toBe(false);
    expect(parent.open).toBe(false);
    expect(historyCandidate(-1, paneId)).toBeUndefined();
    end.hidden = false;
    jumpTo(690);
    expect([parent.open, inner.open, other.open]).toEqual([true, true, false]);
    root.dispatchEvent(new Event("scrollend"));
    await tick();
    expect(end).toHaveFocus();
    expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(90);
  });

  it("ドロワーを閉じてから見出しだけが消えたときは同じ本文に戻す", async () => {
    const { root, end, paneId } = setup();
    end.scrollIntoView = vi.fn();
    expect(store.jump(paneId, end, true)).toBe(true);
    end.remove();
    await vi.advanceTimersByTimeAsync(300);
    expect(root).toHaveFocus();
  });
});

describe("表示中のタブと目次移動", () => {
  it("再描画中に失効した地点を飛ばして別文書へ戻っても、出発地点を先頭で上書きしない", async () => {
    const b = { id: "b", path: "b.md", title: "b" };
    tabStore.addOrActivate(b);
    historyStore.record(b);
    const { root, paneId, end, jumpTo, replace } = setup();
    end.dataset.sourceLine = "30";
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    const tab = tabStore.tabs.find((t) => t.id === "a")!;
    expect(historyStore.current.positions.rendered?.position.top).toBe(690);
    replace();
    await navigateHistory(-1);
    // A₁ の見出しだけが変わり、A₂ は残った。新しい本文はまだ数値復元前。
    root.children[0].textContent = "Changed";
    root.scrollTop = 0;
    cleanups.push(
      mountReadingView({
        paneId,
        root,
        tab,
        revision: 2,
        mode: "rendered",
        outline: [],
        current: () => tabStore.activeTabId === tab.id,
        reset: false,
        onNavigate: vi.fn(),
      })
    );
    await Promise.resolve();
    vi.advanceTimersByTime(100);
    expect(tabStore.activeTabId).toBe(b.id);
    expect(historyStore.confirm(historyStore.arrival(b)!.travel)).toBe(true);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(690);
    expect(historyCandidate(1)?.location?.position.top).toBe(690);
    expect(historyStore.entries).toHaveLength(3);
  });

  it("通常の数値復元中に分割・目次移動するときも現在の見出しを記録する", () => {
    const { paneId, jumpTo } = setup(true);
    expect(store.preserve(paneId)?.position.anchor?.section).toBe("start");
    jumpTo(690);
    expect(historyCandidate(-1, paneId)?.location?.position.anchor?.section).toBe("start");
  });

  it("幅変更の補正で数値が変わったあとも、同じ見出しの再選択で記録しない", () => {
    const { paneId, root, jumpTo, end } = setup(true);
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    store.preserve(paneId);
    end.getBoundingClientRect = () => new DOMRect(0, 830 - root.scrollTop, 400, 35);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(810);
    jumpTo(810);
    expect(historyCandidate(-1, paneId)?.location?.position.heading).toBe("start");
  });

  it("別の本文内の aria-modal 属性は無視し、実際のダイアログからはフォーカスを奪わない", () => {
    const { root, jumpTo, goTo } = setup();
    const other = document.createElement("section");
    other.innerHTML = '<div aria-modal="true" role="dialog" hidden>例</div>';
    document.body.append(other);
    cleanups.push(() => other.remove());
    jumpTo(690);
    void navigateHistory(-1);
    vi.advanceTimersByTime(70);
    expect(root).toHaveFocus();
    goTo(90);
    jumpTo(690);
    void navigateHistory(-1);
    const dialog = document.createElement("div");
    dialog.tabIndex = -1;
    document.body.append(dialog);
    const trap = focusTrap(dialog, { onEscape: vi.fn() });
    cleanups.push(() => {
      trap.destroy();
      dialog.remove();
    });
    dialog.focus();
    vi.advanceTimersByTime(70);
    expect(dialog).toHaveFocus();
  });

  it("本文の行幅が一定でも余白を含む幅を監視し、目次の移動元を記録する", () => {
    const { root, paneId, jumpTo, resize } = setup();
    expect(observe).toHaveBeenCalledWith(root, { box: "border-box" });
    resize(480);
    jumpTo(690);
    expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(90);
  });

  it("文書先頭の余白が幅に応じて変わっても、先頭からスクロールしない", () => {
    workspaceStore.addPane();
    const { root, resize, goTo } = setup();
    goTo(0);
    for (const width of [280, 560, 420, 610]) {
      const padding = Math.max(22, 0.055 * width);
      root.children[0].getBoundingClientRect = () =>
        new DOMRect(0, padding - root.scrollTop, width, 36);
      resize(width);
      resized();
      vi.advanceTimersByTime(80);
      expect(root.scrollTop).toBe(0);
      expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(0);
    }
  });

  it("非表示から再表示する際、幅の変更に伴う scrollend で古い位置を上書きしない", () => {
    workspaceStore.addPane();
    const { root, resize, goTo } = setup();
    resize(0);
    resized();
    goTo(0);
    resize(280);
    resized();
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(90);
    resize(720);
    goTo(690);
    resized();
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(90);
  });

  it("目次以外の移動や現在地の自動追従では戻り先を置き換えない", () => {
    const { root, paneId, jumpTo, goTo } = setup();
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    for (const top of [335, 810, 30]) {
      store.interrupt(paneId);
      tocStore.setActiveId("another");
      goTo(top);
      expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(90);
    }
    jumpTo(110);
    expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(30);
  });

  it("見出しの ID が他の要素と重複していても履歴の説明と目次の現在地を見出しに戻す", () => {
    const { root, paneId, jumpTo } = setup();
    const id = `view-${paneId}-start--duplicate-1`;
    tocStore.setHeadings([{ id, referenceId: "start", text: "冒頭", level: 2 }]);
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    expect(historyCandidate(-1, paneId)?.location?.heading).toBe("冒頭");
    void navigateHistory(-1);
    vi.advanceTimersByTime(80);
    expect(tocStore.activeId).toBe(id);
    expect(root).toHaveFocus();
  });

  it("実移動時だけ記録して到着後の再選択では保持し、本文に戻る", () => {
    const { root, paneId, jumpTo } = setup();
    jumpTo(90);
    expect(historyCandidate(-1, paneId)?.location).toBeUndefined();
    vi.advanceTimersByTime(400);
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    expect(historyCandidate(-1, paneId)?.location?.position.heading).toBe("start");
    jumpTo(690);
    void navigateHistory(-1);
    void navigateHistory(-1);
    vi.advanceTimersByTime(80);
    expect(root.scrollTop).toBe(90);
    expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(90);
    expect(tocStore.activeId).toBe(`view-${paneId}-start`);
    expect(root).toHaveFocus();
    expect(historyCandidate(-1, paneId)?.location).toBeUndefined();
  });
  it("連続選択中の通過位置は使わず、手動操作後の新しい移動元を残す", () => {
    const { root, paneId, jumpTo, goTo } = setup();
    jumpTo(140);
    jumpTo(400);
    expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(90);
    root.dispatchEvent(new WheelEvent("wheel"));
    goTo(540);
    jumpTo(650);
    expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(540);
    root.dispatchEvent(new Event("scrollend"));
    goTo(720);
    expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(540);
  });
  it("最初の目次移動の途中で戻り、進むと中断した場所に着く", () => {
    const { root, jumpTo, goTo } = setup();
    jumpTo(370);
    expect(historyStore.entries).toHaveLength(1);
    expect(historyCandidate(-1)?.location?.position.top).toBe(90);
    void navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(90);
    expect(historyCandidate(1)?.location?.position.top).toBe(370);
    goTo(105);
    void navigateHistory(1);
    vi.advanceTimersByTime(90);
    expect(root.scrollTop).toBe(370);
    expect(historyCandidate(-1)?.location?.position.top).toBe(105);
    expect(historyStore.entries).toHaveLength(2);
  });

  it("移動を取り消した場合は分岐せず、到着後の選択は 1 回ずつ戻れる", () => {
    const { root, jumpTo } = setup();
    jumpTo(500);
    jumpTo(90);
    root.dispatchEvent(new Event("scrollend"));
    expect(historyStore.entries).toHaveLength(1);
    jumpTo(500);
    root.dispatchEvent(new Event("scrollend"));
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    void navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(500);
    void navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(90);
  });

  it("移動中に操作ペインを切り替えて戻っても、前の要求を確定しない", () => {
    const other = workspaceStore.addPane()!;
    const { paneId, root, jumpTo } = setup();
    jumpTo(690);
    root.dispatchEvent(new Event("scrollend"));
    void navigateHistory(-1);
    workspaceStore.activate(other);
    workspaceStore.activate(paneId);
    vi.advanceTimersByTime(100);
    expect(root.scrollTop).toBe(690);
    expect(historyStore.index).toBe(1);
    expect(historyStore.request?.retry).toBe(true);
    expect(root).not.toHaveFocus();
    void navigateHistory(-1);
    vi.advanceTimersByTime(100);
    expect(historyStore.index).toBe(0);
    expect(root.scrollTop).toBe(90);
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown", "navigation", "replace", "hidden"])(
    "復帰完了前の %s で古い補正とフォーカス移動を中止する",
    (kind) => {
      const { root, paneId, jumpTo, replace, hide } = setup();
      jumpTo(680);
      void navigateHistory(-1);
      if (kind === "navigation") store.interrupt(paneId);
      else if (kind === "replace") replace();
      else if (kind === "hidden") hide();
      else
        root.dispatchEvent(
          kind === "keydown" ? new KeyboardEvent(kind, { key: "PageDown" }) : new Event(kind)
        );
      root.scrollTop = 780;
      root.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(150);
      expect(root.scrollTop).toBe(780);
      expect(root).not.toHaveFocus();
      if (kind !== "hidden" && kind !== "replace") {
        expect(historyCandidate(-1, paneId)?.location?.position.top).toBe(90);
        expect(sessionUiStateStore.getScroll("a", "rendered")).toBe(780);
      }
    }
  );
});
