import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { tick } from "svelte";
import { mountReadingView } from "./reading-view";
import { focusTrap } from "./focus-trap";
import { closeSearchAndFocus, focusDocument } from "./document-focus";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { readingPositionStore as store } from "$lib/stores/reading-position.svelte";
import { sessionUiStateStore } from "$lib/stores/session-ui-state.svelte";
import { historyStore } from "$lib/stores/history.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { navigateHistory, historyCandidate } from "./history-actions";
import { tocStore } from "$lib/stores/toc.svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { setupTableScroll, tableView } from "$lib/markdown/table-scroll";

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
