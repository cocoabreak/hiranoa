import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusReadingTarget } from "$lib/actions/focus-trap";
import { setupLinkPreviewTrigger } from "$lib/actions/link-preview";
import { indexText, locate } from "$lib/annotations";
import { LinkPreviewStore } from "$lib/stores/link-preview.svelte";
import { computeReadingStats } from "./reading-stats";
import { readingPositions } from "./reading-position";
import { applyHighlights, matchParts } from "./search-highlight";
import { sanitizeHtml } from "./sanitize";
import { revealInTable, setupTableScroll, tableView } from "./table-scroll";
import { buildToc } from "./toc-dom";

const table =
  "<table><caption>時刻</caption><tr><th scope='row'>朝</th><td>写<strong>真</strong></td></tr></table>";
const manual = vi.fn();
const observe = vi.fn();
const unobserve = vi.fn();
const disconnect = vi.fn();
let root: HTMLElement;
let resize: (element: Element) => void;
let cleanup: ReturnType<typeof setupTableScroll>;

beforeEach(() => {
  vi.useFakeTimers();
  manual.mockClear();
  observe.mockClear();
  unobserve.mockClear();
  disconnect.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: (entries: { target: Element }[]) => void) {
        resize = (target) => fn([{ target }]);
      }
      observe = observe;
      unobserve = unobserve;
      disconnect = disconnect;
    }
  );
  root = document.createElement("main");
  root.innerHTML = table;
  document.body.append(root);
  Object.defineProperties(root, {
    clientHeight: { value: 250, configurable: true },
    clientWidth: { value: 400 },
  });
});
afterEach(() => {
  cleanup?.destroy();
  cleanup = undefined;
  root.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(locale: "ja" | "en" = "ja") {
  cleanup = setupTableScroll(root, locale, manual);
}

function size(table: HTMLTableElement, width = 250, content = 900) {
  const view = tableView(table)!;
  const sizes = { width, content };
  const { viewport } = view;
  Object.defineProperties(viewport, {
    clientWidth: { get: () => sizes.width - (parseInt(viewport.style.marginRight) || 0) },
    scrollWidth: { get: () => Math.max(sizes.content, viewport.clientWidth) },
  });
  view.measure();
  return { view, viewport, sizes };
}

function key(el: Element, key: string, options = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  el.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("表の独立スクロール", () => {
  it("外側の表だけを一度囲み、表番号に幅を反映せず、解除時に同じノードを戻す", () => {
    root.innerHTML =
      table +
      `<blockquote>${table}</blockquote><ul><li>${table}</li></ul>
      <details>${table}</details><table><tr><td>${table}</td></tr></table>
      <pre>${table}</pre><div class="katex">${table}</div><div class="viewer-plugin--mermaid">${table}</div>`;
    const before = root.innerHTML;
    const tables = [...root.querySelectorAll("table")];
    mount("en");
    expect(setupTableScroll(root, "en", manual)).toBeUndefined();
    expect(root.querySelectorAll(".table-scroll-area")).toHaveLength(5);
    const first = size(tables[0], 300, 300);
    const { view, viewport } = size(tables[1]);
    expect(first.viewport).not.toHaveAttribute("tabindex");
    expect(first.viewport).not.toHaveAttribute("role");
    expect(viewport).toHaveAccessibleName("Table 2");
    expect(view.controls!.bar).toHaveAccessibleName("Horizontal scrolling for table 2");
    expect(view.controls!.bar.lang).toBe("en");
    expect(view.controls!.left).toHaveAccessibleName("Scroll table left");
    expect(view.controls!.right.title).toBe("Scroll table right");
    expect(viewport.firstElementChild).toBe(tables[1]);
    expect(tableView(tables[5])?.table).toBe(tables[4]);
    cleanup!.destroy();
    cleanup = undefined;
    expect(root.innerHTML).toBe(before);
    expect([...root.querySelectorAll("table")]).toEqual(tables);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("本文直下で収まる分だけ余白を使い、幅が変わっても加算しない", () => {
    root.style.paddingRight = "12px";
    root.innerHTML = table + `<blockquote>${table}</blockquote>`;
    mount();
    const [first, second] = root.querySelectorAll("table");
    const { view, viewport, sizes } = size(first, 200, 208);
    expect(viewport.style.marginRight).toBe("-8px");
    expect(size(second, 200, 208).view.max).toBe(8);
    view.measure();
    expect(viewport.style.marginRight).toBe("-8px");
    expect(view.controls).toBeUndefined();
    sizes.content = 209;
    resize(first);
    resize(view.frame);
    vi.advanceTimersByTime(20);
    expect(viewport.style.marginRight).toBe("");
    expect(view.max).toBe(9);
    expect(view.controls?.bar).toHaveAccessibleName("表 1 の横スクロール");
  });

  it("余白を使うと表の幅も増す場合は、元の幅で実際の端まで移動する", () => {
    root.style.paddingRight = "12px";
    mount();
    const view = tableView(root.querySelector("table")!)!;
    const { viewport } = view;
    Object.defineProperties(viewport, {
      clientWidth: { get: () => (viewport.style.marginRight ? 206 : 200) },
      scrollWidth: { get: () => viewport.clientWidth + 6 },
    });
    view.measure();
    expect(viewport.style.marginRight).toBe("");
    view.controls!.right.click();
    expect(viewport.scrollLeft).toBe(6);
    expect(view.controls!.right.tabIndex).toBe(-1);
  });

  it("閉じた折りたたみに寸法が残っても、表示中の横位置を保つ", () => {
    root.innerHTML = `<details><summary>表示</summary>${table}</details>`;
    const details = root.querySelector("details")!;
    mount();
    const { view, viewport, sizes } = size(root.querySelector("table")!);
    expect(view.controls).toBeUndefined();
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    vi.advanceTimersByTime(32);
    view.controls!.right.click();
    expect(viewport.scrollLeft).toBe(200);
    manual.mockClear();
    root.querySelector("summary")!.click();
    expect(manual).toHaveBeenCalledOnce();
    expect(details.open).toBe(false);
    viewport.scrollLeft = 0;
    sizes.content = 100;
    resize(view.frame);
    vi.advanceTimersByTime(32);
    sizes.content = 900;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    vi.advanceTimersByTime(32);
    expect(viewport.scrollLeft).toBe(200);
  });

  it("縦に収まる表でも最終行と下端バーの手前まで追従し、低い画面と通常幅で解除する", () => {
    root.innerHTML = "<table><tr><td>先頭</td></tr><tr><td id='end'>末尾</td></tr></table>";
    mount();
    const { view, viewport, sizes } = size(root.querySelector("table")!);
    const bar = view.controls!.bar;
    const last = view.table.rows[1];
    view.table.style.lineHeight = "24px";
    Object.defineProperty(view.frame, "offsetHeight", { value: 206 });
    Object.defineProperty(bar, "offsetHeight", { value: 46 });
    Object.defineProperties(viewport, {
      offsetHeight: { value: 160 },
      clientHeight: { value: 150 },
    });
    viewport.getBoundingClientRect = () => new DOMRect(0, 50, 250, 160);
    last.getBoundingClientRect = () => new DOMRect(0, 135, 250, 65);
    const space = () => bar.style.marginBottom;
    view.measure();
    expect(bar).toHaveClass("is-sticky");
    expect(space()).toBe("75px");
    expect(viewport.style.marginTop).toBe("-75px");
    expect(viewport.style.getPropertyValue("--table-bar-height")).toBe("46px");
    expect(observe).toHaveBeenCalledWith(last);
    last.getBoundingClientRect = () => new DOMRect(0, 105, 250, 95);
    resize(last);
    vi.advanceTimersByTime(32);
    expect(space()).toBe("105px");
    Object.defineProperty(root, "clientHeight", { value: 70 });
    resize(root);
    vi.advanceTimersByTime(32);
    expect(bar).toHaveClass("is-sticky");
    expect(space()).toBe("34px");
    Object.defineProperty(root, "clientHeight", { value: 69 });
    view.measure();
    expect(bar).not.toHaveClass("is-sticky");
    expect(space()).toBe("");
    expect(viewport.style.marginTop).toBe("");
    expect(viewport.style.getPropertyValue("--table-bar-height")).toBe("");
    view.controls!.right.click();
    expect(viewport.scrollLeft).toBe(200);
    Object.defineProperty(root, "clientHeight", { value: 250 });
    view.measure();
    expect(view.controls!.bar).toBe(bar);
    expect(space()).toBe("105px");
    sizes.content = 200;
    view.measure();
    expect(space()).toBe("");
    expect(viewport.style.marginTop).toBe("");
    expect(view.controls).toBeUndefined();
  });

  it("最後に見える行の高さだけで判定し、下のキャプションと標準バーを常に残す", () => {
    root.innerHTML =
      "<table><caption>記録</caption><tr><td>先</td></tr><tr><td>末</td></tr><tr hidden><td>非表示</td></tr></table>";
    Object.defineProperty(root, "clientHeight", { value: 126 });
    mount();
    const { view, viewport } = size(root.querySelector("table")!);
    const [, last, hidden] = view.table.rows;
    const bar = view.controls!.bar;
    Object.defineProperty(bar, "offsetHeight", { value: 46 });
    view.table.style.lineHeight = "24px";
    const box = (y: number, h: number) => new DOMRect(0, y, 250, h);
    viewport.getBoundingClientRect = () => box(0, 180);
    last.getBoundingClientRect = () => box(95, 75);
    view.measure();
    // 80 px の空きに行は収まるが、下端の 10 px を含めると収まらない。
    expect(bar.style.marginBottom).toBe("85px");
    expect(observe).toHaveBeenCalledWith(last);
    expect(observe).not.toHaveBeenCalledWith(hidden);
    last.getBoundingClientRect = () => box(45, 90);
    resize(last);
    vi.advanceTimersByTime(32);
    expect(bar.style.marginBottom).toBe("69px"); // 末尾の文字 24 px と行の下の 45 px
    hidden.hidden = false;
    hidden.getBoundingClientRect = () => box(135, 35);
    resize(last);
    vi.advanceTimersByTime(32);
    expect(unobserve).toHaveBeenCalledWith(last);
    expect(observe).toHaveBeenCalledWith(hidden);
    expect(bar.style.marginBottom).toBe("45px");
  });

  it.each([20, 0])("最終行の上に操作バーが %i px 残る位置へ復帰する", (visible) => {
    root.innerHTML = "<table><tr><td>前</td></tr><tr><td>最後</td></tr></table>";
    mount();
    const { view, viewport } = size(root.querySelector("table")!);
    const [first, last] = view.table.rows;
    const bar = view.controls!.bar;
    const box = (y: number, h: number) => new DOMRect(0, y, 250, h);
    let rowTop = visible;
    root.getBoundingClientRect = () => box(0, 250);
    root.scrollTop = 300;
    view.table.style.lineHeight = "24px";
    Object.defineProperty(bar, "offsetHeight", { value: 46 });
    bar.getBoundingClientRect = () => box(Math.min(0, rowTop - 46), 46);
    view.frame.getBoundingClientRect = () => box(rowTop - 146, 256);
    viewport.getBoundingClientRect = () => box(rowTop - 100, 210);
    first.getBoundingClientRect = () => box(rowTop - 100, 100);
    last.getBoundingClientRect = () => box(rowTop, 100);
    view.measure();
    expect(viewport.style.getPropertyValue("--table-bar-height")).toBe("");
    const index = readingPositions(root, "rendered");
    const saved = index.capture();
    expect(saved.anchor).toMatchObject({ blockIndex: 1, blockY: 0, y: visible, tag: "TR" });
    root.scrollTop -= 100;
    rowTop += 100;
    expect(index.locate(saved)?.top).toBe(300);
  });

  it("追従中に罫線だけが見える行を飛ばし、バーが消えても読めた行を復元する", () => {
    root.innerHTML = "<table><tr><td>前</td></tr><tr><td>読んでいた行</td></tr></table>";
    mount();
    const { view, viewport, sizes } = size(root.querySelector("table")!);
    const [first, second] = view.table.rows;
    const box = (y: number, h: number) => new DOMRect(0, y, 250, h);
    root.getBoundingClientRect = () => box(0, 250);
    root.scrollTop = 600;
    view.frame.getBoundingClientRect = () => box(-300, 600);
    viewport.getBoundingClientRect = () => box(-254, 554);
    const bar = view.controls!.bar;
    bar.classList.add("is-sticky");
    bar.getBoundingClientRect = () => box(0, 46);
    first.getBoundingClientRect = () => box(-8, 60);
    second.getBoundingClientRect = () => box(52, 60);
    const range = document.createRange();
    Object.defineProperty(range, "getClientRects", { value: () => [box(4, 24)] });
    const mock = vi.spyOn(document, "createRange").mockReturnValue(range);
    try {
      const index = readingPositions(root, "rendered");
      const saved = index.capture();
      expect(saved.anchor).toMatchObject({ blockIndex: 1, blockY: 6, tag: "TR" });
      expect(index.locate(saved)?.top).toBe(600);
      sizes.content = 150;
      view.measure();
      second.getBoundingClientRect = () => box(21, 48);
      expect(index.locate(saved)?.top).toBe(615);
    } finally {
      mock.mockRestore();
    }
  });

  it("連打・矢印と標準の横移動を区別し、端に着いてもフォーカスを保つ", () => {
    mount();
    const { view, viewport } = size(root.querySelector("table")!);
    const { left, right, bar } = view.controls!;
    expect(bar.querySelector("span")?.dataset.label).toBe("横スクロール");
    expect(left).toHaveAttribute("aria-disabled", "true");
    expect(right).toHaveAccessibleName("表を右へスクロール");
    expect(right.title).toBe("表を右へスクロール");
    right.focus();
    right.click();
    expect(viewport.scrollLeft).toBe(200);
    expect(key(right, "ArrowRight")).toBe(true);
    expect(viewport.scrollLeft).toBe(400);
    right.click();
    right.click();
    right.click();
    expect(viewport.scrollLeft).toBe(650);
    expect(right).toHaveFocus();
    expect(right.tabIndex).toBe(-1);
    expect(left.tabIndex).toBe(0);
    expect(key(right, "ArrowLeft")).toBe(true);
    expect(viewport.scrollLeft).toBe(450);
    manual.mockClear();
    for (const options of [
      { altKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { metaKey: true },
      { isComposing: true },
    ])
      expect(key(right, "ArrowRight", options)).toBe(false);
    expect(key(right, "ArrowDown")).toBe(false);
    expect(key(view.table, "ArrowRight")).toBe(false);
    expect(manual).not.toHaveBeenCalled();
    expect(key(viewport, "ArrowLeft")).toBe(false);
    expect(manual).toHaveBeenCalledOnce();
    viewport.scrollLeft = 0;
    viewport.dispatchEvent(new Event("scroll"));
    expect(left.tabIndex).toBe(-1);
    expect(manual).toHaveBeenCalledOnce();
  });

  it.each([0, 1])(
    "右書きでも左端から始め、表示幅変更と非表示を挟んで右端を越えない（右端 %i）",
    (right) => {
      mount();
      const { view, viewport, sizes } = size(root.querySelector("table")!);
      viewport.style.direction = "rtl";
      let x = right;
      Object.defineProperty(viewport, "scrollLeft", {
        get: () => x,
        set: (value: number) => {
          x = Math.min(right, Math.max(right - sizes.content + sizes.width, value));
        },
      });
      view.measure();
      viewport.dispatchEvent(new Event("scroll"));
      expect(viewport.scrollLeft).toBe(right - 650);
      expect(view.controls!.left.tabIndex).toBe(-1);
      view.controls!.right.click();
      expect(viewport.scrollLeft).toBe(right - 450);
      sizes.width = 0;
      viewport.scrollLeft = 0;
      viewport.dispatchEvent(new Event("scroll"));
      view.measure();
      sizes.width = 300;
      view.measure();
      expect(viewport.scrollLeft).toBe(right - 400);
      sizes.width = 800;
      view.measure();
      expect(viewport.scrollLeft).toBe(right);
      expect(view.controls!.right.tabIndex).toBe(-1);
    }
  );

  it("収まれば自分のフォーカスだけを退避し、他の表の位置に触れない", () => {
    root.innerHTML = table + table;
    mount();
    const [first, second] = root.querySelectorAll("table");
    const { view, viewport, sizes } = size(first);
    const other = size(second);
    other.view.controls!.right.click();
    view.controls!.right.focus();
    sizes.content = 220;
    view.measure();
    expect(viewport).toHaveFocus();
    expect(viewport.tabIndex).toBe(-1);
    expect(viewport).not.toHaveAttribute("aria-label");
    expect(view.frame.querySelector("button")).toBeNull();
    sizes.content = 400;
    view.measure();
    other.view.controls!.left.focus();
    sizes.content = 200;
    view.measure();
    expect(other.view.controls!.left).toHaveFocus();
    expect(other.viewport.scrollLeft).toBe(200);
  });

  it("描画の差し替えと解除後、遅い寸法通知で旧ボタンや表を復活させない", () => {
    mount();
    const { view, viewport } = size(root.querySelector("table")!);
    const right = view.controls!.right;
    resize(view.table);
    root.innerHTML = table;
    expect(cleanup!.current()).toBe(false);
    cleanup!.destroy();
    cleanup = undefined;
    resize(view.frame);
    vi.advanceTimersByTime(32);
    right.click();
    expect(viewport.scrollLeft).toBe(0);
    expect(root.querySelector("button")).toBeNull();
    expect(root.querySelector("table")).not.toBe(view.table);
  });

  it("文書内の inert には操作を足さず、本文外の一時的な inert と区別する", async () => {
    root.innerHTML = `<div inert>${table}</div>${table}`;
    root.setAttribute("inert", "");
    mount();
    const [hidden, other] = root.querySelectorAll("table");
    const { view, viewport } = size(hidden);
    expect(view.controls).toBeUndefined();
    expect(viewport).not.toHaveAttribute("tabindex");
    const active = size(other);
    expect(active.view.controls).toBeUndefined();
    root.removeAttribute("inert");
    await vi.advanceTimersByTimeAsync(32);
    expect(view.controls).toBeUndefined();
    expect(active.view.controls).toBeDefined();
    active.view.controls!.right.click();
    expect(active.viewport.scrollLeft).toBe(200);
    root.setAttribute("inert", "");
    active.sizes.width = 850;
    resize(root);
    await vi.advanceTimersByTimeAsync(32);
    expect(active.view.x).toBe(200);
    root.removeAttribute("inert");
    await vi.advanceTimersByTimeAsync(32);
    expect(active.viewport.scrollLeft).toBe(50);
    expect(active.view.controls!.right.tabIndex).toBe(-1);
  });

  it("一時的な inert の解除を待つ間に破棄した表を再計測しない", async () => {
    root.setAttribute("inert", "");
    mount();
    const { view } = size(root.querySelector("table")!);
    const spy = vi.spyOn(MutationObserver.prototype, "disconnect");
    try {
      cleanup!.destroy();
      cleanup = undefined;
      expect(spy).toHaveBeenCalled();
      root.removeAttribute("inert");
      await vi.advanceTimersByTimeAsync(32);
      expect(view.controls).toBeUndefined();
      expect(root.querySelector(".table-scroll-area")).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("表がなければイベントや監視を追加しない", () => {
    root.innerHTML = "<p>短い文章</p>";
    const add = vi.spyOn(root, "addEventListener");
    mount();
    expect(cleanup).toBeUndefined();
    expect(add).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "検索・引用・読了時間・目次に操作部を含めない（同じ語の有無 %s）",
    async (exists) => {
      root.innerHTML = `<h2>記録</h2>${exists ? "<p>横スクロール</p>" : ""}${table}`;
      const before = buildToc(root);
      const stats = computeReadingStats(root);
      const index = indexText(root);
      const selection = document.createRange();
      selection.selectNodeContents(root.querySelector("td")!);
      const anchor = index.capture(selection, "first")!;
      mount();
      size(root.querySelector("table")!);
      expect(computeReadingStats(root)).toEqual(stats);
      expect(buildToc(root)).toEqual(before);
      expect(indexText(root).text).toEqual(index.text);
      expect((await applyHighlights(root, "横スクロール", false)).marks).toHaveLength(
        exists ? 1 : 0
      );
      const { marks } = await applyHighlights(root, "写真", false);
      expect(marks).toHaveLength(1);
      expect(matchParts(marks[0])).toHaveLength(2);
      const next = indexText(root);
      expect(next.text).toEqual(index.text);
      const position = locate(next, anchor, "after")!;
      expect(next.range(position, anchor.quote.length)?.toString()).toBe("写真");
    }
  );

  it("既に tabindex のあるセルに本文として移る場合だけ表の位置を保つ", () => {
    const cell = root.querySelector("td")!;
    cell.tabIndex = -1;
    mount();
    const { viewport } = size(root.querySelector("table")!);
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 250, 150);
    cell.getBoundingClientRect = () => new DOMRect(210, 20, 60, 30);
    const lifetime = new AbortController();
    focusReadingTarget(cell, lifetime.signal);
    expect(cell).toHaveFocus();
    expect(viewport.scrollLeft).toBe(0);
    cell.blur();
    lifetime.abort();
    expect(cell).toHaveAttribute("tabindex", "-1");
    cell.focus();
    expect(viewport.scrollLeft).toBeGreaterThan(0);
  });

  it("一致の後半だけが隠れた場合は必要な距離だけ移動し、既に読める場合は動かない", async () => {
    mount();
    const { view, viewport } = size(root.querySelector("table")!);
    const { marks } = await applyHighlights(root, "写真", false);
    const parts = matchParts(marks[0]);
    viewport.getBoundingClientRect = () => new DOMRect(10, 0, 250, 100);
    parts.forEach((part, i) => {
      part.getBoundingClientRect = () => new DOMRect(230 + 20 * i - viewport.scrollLeft, 0, 20, 20);
    });
    revealInTable(view, parts, 2);
    expect(viewport.scrollLeft).toBe(12);
    revealInTable(view, parts, 2);
    expect(viewport.scrollLeft).toBe(12);
    expect(manual).not.toHaveBeenCalled();
  });

  it.each(["ABCD EFGH", "AB<strong>CD</strong> EFGH"])(
    "折り返した広い一致は最初の行を表示する（%s）",
    async (text) => {
      root.innerHTML = `<table><tr><td>${text}</td></tr></table>`;
      mount();
      const { view, viewport } = size(root.querySelector("table")!);
      const { marks } = await applyHighlights(root, "ABCD EFGH", false);
      const parts = matchParts(marks[0]);
      const first = new DOMRect(450, 10, 20, 20);
      const next = new DOMRect(10, 30, 100, 20);
      const both = new DOMRect(10, 10, 460, 40);
      viewport.getBoundingClientRect = () => new DOMRect(0, 0, 250, 150);
      parts[0].getBoundingClientRect = () => (parts.length === 1 ? both : first);
      Object.defineProperty(parts[0], "getClientRects", { value: () => [first, next] });
      for (const part of parts.slice(1)) part.getBoundingClientRect = () => next;
      expect(revealInTable(view, parts, 2)).toEqual(first);
      expect(viewport.scrollLeft).toBe(448);
    }
  );

  it("操作部のクリック・プレビュー・メニューを祖先リンクへ渡さず、セルのリンクは保持する", async () => {
    const reader = vi.fn();
    const store = new LinkPreviewStore(reader);
    root.innerHTML = sanitizeHtml(`<a href="guide.md">${table}</a>
      <table><tr><td><a href="next.md" class="table-scroll-bar" data-hiranoa-screen="table">次</a>
        <button class="table-scroll-area">偽物</button></td></tr></table>`);
    const [outer, inner] = root.querySelectorAll("a");
    const fake = root.querySelector("button")!;
    expect(inner).not.toHaveAttribute("data-hiranoa-screen");
    const stop = setupLinkPreviewTrigger(root, {
      current: { sourceId: "source", path: "notes.md" },
      sourceGeneration: 1,
      store,
    });
    mount();
    const { view, viewport } = size(root.querySelector("table")!);
    const other = size(root.querySelectorAll("table")[1]);
    const { left, right, bar } = view.controls!;
    const link = vi.fn((event: Event) => event.preventDefault());
    const types = ["click", "auxclick", "contextmenu"];
    for (const type of types) root.addEventListener(type, link);
    try {
      outer.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      expect(store.status).toBe("waiting");
      outer.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: right }));
      for (const el of [bar, left, right.querySelector("path")!, viewport]) {
        el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: outer }));
        el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        for (const type of types) {
          expect(el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))).toBe(
            false
          );
        }
      }
      await vi.advanceTimersByTimeAsync(600);
      expect(reader).not.toHaveBeenCalled();
      expect(link).not.toHaveBeenCalled();
      expect(viewport.scrollLeft).toBe(200);
      fake.click();
      expect(other.viewport.scrollLeft).toBe(0);
      inner.click();
      expect(link).toHaveBeenCalledTimes(2);
      inner.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      expect(store.status).toBe("waiting");
    } finally {
      stop();
    }
  });

  it("印刷中の幅と横位置は画面に反映しない", () => {
    mount();
    const { view, viewport, sizes } = size(root.querySelector("table")!);
    view.controls!.right.click();
    window.dispatchEvent(new Event("beforeprint"));
    sizes.width = 950;
    viewport.scrollLeft = 0;
    viewport.dispatchEvent(new Event("scroll"));
    resize(view.frame);
    vi.advanceTimersByTime(32);
    sizes.width = 250;
    window.dispatchEvent(new Event("afterprint"));
    vi.advanceTimersByTime(32);
    expect(viewport.scrollLeft).toBe(200);
    expect(view.controls).toBeDefined();
  });
});
