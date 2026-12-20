import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { tick } from "svelte";
import { mountReadingView } from "./reading-view";
import { focusTrap } from "./focus-trap";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { readingPositionStore as store } from "$lib/stores/reading-position.svelte";
import { sessionUiStateStore } from "$lib/stores/session-ui-state.svelte";
import { historyStore } from "$lib/stores/history.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { navigateHistory, historyCandidate } from "./history-actions";
import { tocStore } from "$lib/stores/toc.svelte";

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
function setup(loading = false) {
  const root = document.createElement("main");
  root.tabIndex = -1;
  root.innerHTML = '<h2 id="start">Start</h2><h2 id="end">End</h2>';
  document.body.append(root);
  const paneId = workspaceStore.activePaneId;
  let valid = true,
    width = 400;
  Object.defineProperties(root, {
    clientWidth: { get: () => width },
    clientHeight: { value: 200 },
    scrollHeight: { value: 2000 },
  });
  root.getBoundingClientRect = () => new DOMRect(0, 0, width, 200);
  const start = root.children[0] as HTMLElement;
  const end = root.children[1] as HTMLElement;
  if (loading) {
    root.append(document.createElement("img"));
    sessionUiStateStore.restoreScrollPositions("a", { rendered: 90 });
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
  const stop = mountReadingView({
    paneId,
    root,
    tab,
    revision: 1,
    mode: "rendered",
    outline: [],
    images: loading ? new Promise<void>(() => {}) : undefined,
    current: () => valid,
    reset: true,
    onNavigate: vi.fn(),
  });
  cleanups.push(() => {
    stop();
    root.remove();
  });
  vi.advanceTimersByTime(40);
  goTo(90);
  return {
    root,
    paneId,
    end,
    jumpTo,
    goTo,
    replace: () => (valid = false),
    hide: () => (width = 0),
    resize: (value: number) => (width = value),
  };
}

describe("目次の明示選択とフォーカス", () => {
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
