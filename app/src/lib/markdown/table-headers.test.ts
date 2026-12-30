import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readingPositions } from "./reading-position";
import { setupTableScroll, tableView, revealTableTarget } from "./table-scroll";
import { layoutAt, endReached } from "./table-sticky";
import { buildToc, scrollToAnchor } from "./toc-dom";
import { sanitizeHtml } from "./sanitize";
import { indexText } from "$lib/annotations";
import { computeReadingStats } from "./reading-stats";
import { createMarkdownRenderSession } from "./engine";
import { LONG_DOCUMENT_LENGTH } from "./long-document";

const html = `<table style="line-height:24px"><caption>観察</caption>
<thead><tr><th rowspan="2" scope="col">手帳</th><th id="name">記録</th></tr>
<tr><th id="time"><a href="#end">カメラ</a></th></tr></thead>
<tbody>${Array.from({ length: 9 }, (_, i) => `<tr><td>時刻${i}</td><td headers="name time">番号${i}</td></tr>`).join("")}</tbody>
<tfoot><tr><td colspan="2" id="end">脚部</td></tr></tfoot></table>`;

let root: HTMLElement;
let instance: ReturnType<typeof setupTableScroll>;
let resize: (target: Element) => void;
const observe = vi.fn();
const unobserve = vi.fn();
const disconnect = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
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
  document.body.append(root);
});

afterEach(() => {
  instance?.destroy();
  instance = undefined;
  root.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup(wide = true, source = html) {
  root.innerHTML = sanitizeHtml(source);
  const table = root.querySelector("table")!;
  const head = table.tHead!;
  const rows = table.tBodies[0].rows;
  const state = { height: 600, width: 400, content: wide ? 700 : 400, bar: 46, head: 54, foot: 40 };
  const box = (top: number, height: number) => new DOMRect(0, top, state.width, height);
  Object.defineProperties(root, {
    clientWidth: { get: () => state.width },
    clientHeight: { get: () => state.height },
  });
  root.getBoundingClientRect = () => box(0, state.height);
  root.scrollTop = 600;
  const initial = {
    text: indexText(root).text,
    stats: computeReadingStats(root),
    toc: buildToc(root),
  };
  instance = setupTableScroll(root, "ja", vi.fn());
  const view = tableView(table)!;
  const { viewport, frame } = view;
  const y = () => 200 - root.scrollTop;
  const bar = () => (view.controls ? state.bar : 0);
  const start = () => y() + bar();
  const end = () => start() + state.head + 9 * 60 + 40 - state.foot;
  const offset = () =>
    head.hasAttribute("data-hiranoa-screen") ? parseFloat(head.style.top) || 0 : 0;
  const scroll = (top: number) => {
    root.scrollTop = top;
    root.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(32);
  };
  Object.defineProperties(viewport, {
    clientWidth: { get: () => state.width },
    scrollWidth: { get: () => state.content },
  });
  viewport.getBoundingClientRect = () => box(start(), state.head + 9 * 60 + 40);
  frame.getBoundingClientRect = () => box(y(), bar() + state.head + 9 * 60 + 40);
  head.getBoundingClientRect = () => box(start() + offset(), state.head);
  for (const [i, row] of Array.from(head.rows).entries())
    row.getBoundingClientRect = () =>
      box(start() + offset() + (i * state.head) / 2, state.head / 2);
  for (const [i, row] of Array.from(rows).entries())
    row.getBoundingClientRect = () => box(i === 8 ? end() - 60 : start() + state.head + i * 60, 60);
  if (table.tFoot) table.tFoot.rows[0].getBoundingClientRect = () => box(end(), state.foot);
  view.measure();
  if (view.controls) {
    view.controls.bar.getBoundingClientRect = () =>
      box(
        Math.max(
          y(),
          Math.min(
            0,
            y() + bar() + state.head + 580 - view.sticky!.space - view.sticky!.head - state.bar
          )
        ),
        state.bar
      );
    view.measure();
  }
  return { table, head, view, viewport, rows, initial, scroll, box, offset, state };
}

describe("表の列見出しの追従", () => {
  it.each([false, true])(
    "通常・簡易描画で生成した表の見出しと検索対象を一つずつ保つ（長文 %s）",
    async (long) => {
      vi.useRealTimers();
      const source = "|手帳|カメラ|\n|---|---|\n" + "|06:10|06:17|\n".repeat(9);
      const result = await createMarkdownRenderSession().render(
        source + (long ? "\n" + " ".repeat(LONG_DOCUMENT_LENGTH) : ""),
        {
          renderers: { katex: true, mermaid: true, "markdown-dialects": true, "wiki-links": true },
          codeTheme: "dark-plus",
          showLineNumbers: false,
        }
      );
      expect(!!result.simple).toBe(long);
      const { head, offset, initial } = setup(true, result.html);
      expect(offset()).toBeGreaterThan(0);
      expect(root.querySelectorAll("thead")).toHaveLength(1);
      expect(root.querySelector("thead")).toBe(head);
      expect(indexText(root).text).toBe(initial.text);
      expect(root.textContent?.match(/カメラ/g)).toHaveLength(1);
    }
  );

  it("画面付近の表以外は縦移動で測らず、古い監視通知を破棄する", () => {
    let changed: (visible: boolean) => void;
    const stop = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(fn: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
          changed = (isIntersecting) => fn([{ target: view.frame, isIntersecting }]);
        }
        observe = vi.fn();
        disconnect = stop;
      }
    );
    const { view, scroll, head, offset } = setup();
    changed!(true);
    scroll(650);
    expect(offset()).toBeGreaterThan(0);
    changed!(false);
    resize(root);
    vi.advanceTimersByTime(32);
    expect(view.sticky?.deferred).toBe(true);
    expect(layoutAt(view, root.clientHeight).head).toBe(54);
    expect(offset()).toBe(0);
    const read = vi.spyOn(head, "getBoundingClientRect");
    scroll(700);
    expect(read).not.toHaveBeenCalled();
    expect(offset()).toBe(0);
    changed!(true);
    scroll(700);
    expect(view.sticky?.deferred).toBe(false);
    expect(head.getBoundingClientRect().bottom).toBe(80);
    instance?.destroy();
    instance = undefined;
    changed!(true);
    scroll(600);
    expect(offset()).toBe(0);
    expect(stop).toHaveBeenCalledOnce();
  });
  it.each([true, false])("元の複数段の見出しを一緒に動かす（横移動 %s）", (wide) => {
    const { head, table, view, viewport, scroll, initial } = setup(wide);
    const b = wide ? 46 : 0;
    expect(head.getBoundingClientRect().top).toBe(b);
    expect(viewport.querySelectorAll("thead")).toHaveLength(1);
    expect(table.tHead).toBe(head);
    expect(root.querySelectorAll("button")).toHaveLength(wide ? 2 : 0);
    expect(head.hasAttribute("tabindex")).toBe(false);
    expect(head.querySelector("th")!.rowSpan).toBe(2);
    expect(table.tBodies[0].rows[0].cells[1].headers).toBe("name time");
    expect(indexText(root).text).toEqual(initial.text);
    expect(computeReadingStats(root)).toEqual(initial.stats);
    expect(buildToc(root)).toEqual(initial.toc);
    for (let n = 0; n < 4; n++) scroll(600);
    expect(head.getBoundingClientRect().top).toBe(b);
    const before = root.scrollTop;
    view.controls?.right.click();
    expect(root.scrollTop).toBe(before);
    scroll(100);
    expect(head.getBoundingClientRect().top).toBe(100 + b);
    expect(head.hasAttribute("style")).toBe(false);
    expect(head.hasAttribute("data-hiranoa-screen")).toBe(false);
  });

  it("追従する見出しの下端を最後のデータ行に合わせ、脚部の伸縮を反映する", () => {
    const { table, head, view, scroll, state, rows } = setup();
    expect(observe).toHaveBeenCalledWith(table.tFoot);
    expect(observe).toHaveBeenCalledWith(table.caption);
    expect(observe).toHaveBeenCalledWith(head);
    expect(observe).toHaveBeenCalledWith(rows[8]);
    expect(view.sticky?.space).toBe(100);
    expect(view.controls!.bar.style.marginBottom).toBe("154px");
    scroll(700);
    expect(head.getBoundingClientRect().bottom).toBe(80);
    expect(view.controls!.bar.getBoundingClientRect().bottom).toBe(26);
    expect(endReached(view, 40, view.sticky!)).toBe(false);
    expect(endReached(view, 80, view.sticky!)).toBe(true);
    state.foot += 20;
    resize(table.tFoot!);
    vi.advanceTimersByTime(32);
    expect(head.getBoundingClientRect().bottom).toBe(60);
    scroll(850);
    expect(head.getBoundingClientRect().bottom).toBeLessThan(0);
    scroll(600);
    expect(head.getBoundingClientRect().top).toBe(46);
  });

  it("幅・高さの変化で操作バーと見出しを別々に判定し、検索欄を閉じた場合も計算する", () => {
    const { head, view, scroll, state, offset } = setup();
    state.head = 154;
    view.measure();
    expect(head.getBoundingClientRect().top).toBe(46);
    state.height = 550;
    view.measure();
    expect(offset()).toBe(0);
    expect(view.controls!.bar).toHaveClass("is-sticky");
    expect(layoutAt(view, 600)).toMatchObject({ bar: 46, head: 154 });
    expect(offset()).toBe(0);
    state.content = 400;
    view.measure();
    expect(view.controls).toBeUndefined();
    scroll(600);
    expect(head.getBoundingClientRect().top).toBe(0);
    state.head = 190;
    resize(head);
    vi.advanceTimersByTime(32);
    expect(offset()).toBe(0);
  });

  it.each(["thead", "th", "table", "thead tr"])(
    "%s がポインター入力を通すときは見出しを動かさない",
    (selector) => {
      const { view, head, offset, state } = setup();
      const target = root.querySelector<HTMLElement>(selector)!;
      target.style.pointerEvents = "none";
      for (const content of [700, 400]) {
        state.content = content;
        view.measure();
        expect(offset()).toBe(0);
        expect(target.style.pointerEvents).toBe("none");
        expect(head.dataset.hiranoaScreen).toBeUndefined();
      }
    }
  );

  it("ユーザー CSS の独自配置、inert、非表示行の指定を優先する", () => {
    const { head, offset, view, rows } = setup(false);
    head.style.position = "sticky";
    view.measure();
    expect(head.style.position).toBe("sticky");
    expect(offset()).toBe(0);
    head.style.removeProperty("position");
    head.setAttribute("inert", "");
    view.measure();
    expect(offset()).toBe(0);
    head.removeAttribute("inert");
    for (const row of rows) row.style.visibility = "hidden";
    view.measure();
    expect(offset()).toBe(0);
    rows[7].style.removeProperty("visibility");
    view.measure();
    expect(view.sticky?.row).toBe(rows[7]);
    expect(offset()).toBeGreaterThan(0);
  });

  it.each([
    ["thead", "transition-duration:30s"],
    ["thead", "transition-delay:30s!important"],
    ["thead tr", "visibility:hidden"],
    ["thead th", "display:none"],
    ["thead tr", "transform:translateY(24px)"],
    ["thead th", "position:sticky;top:5px"],
    ["thead th", "filter:opacity(0)"],
  ])("%s に %s が指定されたら空の帯や独自配置の見出しを重ねない", (selector, style) => {
    const { view, offset } = setup();
    for (const node of root.querySelectorAll<HTMLElement>(selector)) node.style.cssText = style;
    view.measure();
    expect(offset()).toBe(0);
    expect(view.controls!.bar).toHaveClass("is-sticky");
  });

  it("検索した行の座標に追従見出しを二重に足さず、拡大後の高さを使う", () => {
    const { rows, scroll, state, head } = setup();
    const positions = readingPositions(root, "rendered");
    scroll(380);
    const cell = rows[6].cells[0];
    const point = positions.captureTarget(cell, cell)!;
    expect(point.anchor).toMatchObject({ blockY: 180, y: 280, tag: "TR" });
    expect(positions.locateReflow(point)?.top).toBe(380);
    const header = head.rows[0].cells[0];
    expect(positions.captureTarget(header, header)).toEqual(positions.capture());
    state.head = 108;
    expect(positions.locateReflow(point)?.top).toBe(380);
  });

  it("文書順のまま見出しの下の行を記録し、追従解除・復帰後も同じ行を照合する", () => {
    const { scroll, state, view } = setup();
    const positions = readingPositions(root, "rendered");
    scroll(620);
    const point = positions.capture();
    expect(point.anchor).toMatchObject({ blockIndex: 9, blockY: 0, y: 100, tag: "TR" });
    scroll(100);
    expect(positions.locate(point)?.top).toBe(620);
    state.height = 260;
    view.measure();
    expect(positions.locate(point)?.top).toBe(674);
    expect(positions.locate(point, false, 600)?.top).toBe(620);
    expect(view.shift).toBe(0);
    state.height = 600;
    view.measure();
    scroll(700);
    const end = positions.capture();
    expect(end.anchor).toMatchObject({ blockIndex: 10, blockY: 0, y: 80 });
    scroll(300);
    expect(positions.locate(end)?.top).toBe(700);
  });

  it("見えている列名はその場で、隠れたセルは見出しの下に表示する", () => {
    const { head, scroll, rows, box } = setup(false);
    const link = head.querySelector("a")!;
    link.getBoundingClientRect = () => box(head.getBoundingClientRect().top + 29, 18);
    root.scrollTo = vi.fn();
    expect(revealTableTarget(link, "focus")).toBe(true);
    expect(root.scrollTo).not.toHaveBeenCalled();
    scroll(710);
    revealTableTarget(link, "focus");
    expect(root.scrollTo).toHaveBeenCalledWith({ top: 196, behavior: "instant" });
    scroll(620);
    const cell = rows[6].cells[0];
    cell.id = "observation";
    cell.getBoundingClientRect = () => box(18, 20);
    scrollToAnchor(root, "observation");
    expect(root.scrollTo).toHaveBeenCalledWith({ top: 580, behavior: "smooth" });
    revealTableTarget(cell, "annotation");
    expect(root.scrollTo).toHaveBeenLastCalledWith({ top: 348, behavior: "instant" });
  });

  it("押し上げ中から直前のリンクへ戻るとき、再び現れる列見出しとフォーカス枠を避ける", () => {
    const { head, rows, scroll, box } = setup();
    const link = document.createElement("a");
    link.href = "#time";
    link.textContent = "詳細";
    rows[7].cells[0].append(link);
    link.getBoundingClientRect = () => box(740 - root.scrollTop, 20);
    scroll(700);
    expect(head.getBoundingClientRect().bottom).toBe(80);
    link.focus();
    scroll(root.scrollTop);
    expect(head.getBoundingClientRect().bottom).toBe(100);
    expect(link.getBoundingClientRect().top).toBe(104);
  });

  it.each(["table", "div"])("%s で座標系が変わる場合は見出しを動かさない", (tag) => {
    const { table, view, offset, scroll } = setup(true, "<div>" + html + "</div>");
    const target = tag === "table" ? table : view.frame.parentElement!;
    target.style.transform = "scaleY(2)";
    view.measure();
    scroll(650);
    expect(offset()).toBe(0);
    expect(view.controls!.bar).toHaveClass("is-sticky");
    target.style.removeProperty("transform");
    view.measure();
    expect(offset()).toBeGreaterThan(0);
  });

  it("見出しの移動量を文書内の CSS へ継承しない", () => {
    const { head, offset } = setup(
      true,
      html.replace("<thead>", '<thead style="color:var(--hiranoa-head-shift,red)">')
    );
    expect(offset()).toBeGreaterThan(0);
    expect(head.style.getPropertyValue("--hiranoa-head-shift")).toBe("");
    expect(head.style.color).toContain("var(");
  });

  it("画面を超えるセルでも注釈の先頭行を縦横に表示する", () => {
    const { rows, viewport, box } = setup();
    const cell = rows[6].cells[1];
    cell.getBoundingClientRect = () => box(-600, 1600);
    const range = document.createRange();
    range.selectNodeContents(cell);
    Object.defineProperty(range, "getClientRects", {
      value: () => [
        new DOMRect(0, 0, 0, 0),
        new DOMRect(550, 35, 40, 24),
        new DOMRect(0, 59, 100, 24),
      ],
    });
    root.scrollTo = vi.fn();
    revealTableTarget(cell, "annotation", range);
    expect(viewport.scrollLeft).toBe(194);
    expect(root.scrollTo).toHaveBeenCalledWith({ top: 347, behavior: "instant" });
  });

  it.each([
    "top:5px",
    "position:static",
    "opacity:0.4",
    "transform:translateY(20px)",
    "filter:opacity(0)",
    "mask-image:linear-gradient(transparent,transparent)",
    "clip-path:inset(50%)",
    "mix-blend-mode:multiply",
  ])("見出しに独自の指定 %s がある場合は追従を重ねない", (style) => {
    const { head, scroll, offset } = setup(
      false,
      html.replace("<thead>", `<thead style="${style}">`)
    );
    const original = head.getAttribute("style");
    scroll(620);
    expect(offset()).toBe(0);
    expect(head.getAttribute("style")).toBe(original);
  });

  it("非表示、印刷、破棄にまたがる更新で古い位置指定を残さない", () => {
    const { state, head, scroll, offset, view } = setup(
      true,
      html.replace("<thead>", '<thead style="color: red;">')
    );
    const saved = offset();
    state.width = 0;
    view.measure();
    expect(offset()).toBe(saved);
    state.width = 400;
    window.dispatchEvent(new Event("beforeprint"));
    scroll(100);
    expect(offset()).toBe(saved);
    window.dispatchEvent(new Event("afterprint"));
    vi.advanceTimersByTime(32);
    expect(offset()).toBe(0);
    scroll(600);
    expect(offset()).toBeGreaterThan(0);
    resize(head);
    instance?.destroy();
    instance = undefined;
    vi.advanceTimersByTime(32);
    expect(disconnect).toHaveBeenCalled();
    expect(head.dataset.hiranoaScreen).toBeUndefined();
    expect(head.style.color).toBe("red");
    expect(offset()).toBe(0);
  });
});
