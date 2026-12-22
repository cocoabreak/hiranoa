import { focusReadingTarget, isReadingTarget } from "$lib/actions/focus-trap";
import { revealHeading } from "$lib/actions/heading-focus";
import type { Locale } from "$lib/i18n/index.svelte";
import { enableDirection, tableControls } from "./table-controls";
import { revealOffset, tablePosition, tableStep, tableWidth } from "./table-layout";
import {
  applySticky,
  coveredTop,
  endReached,
  inert,
  layoutAt,
  measureSticky,
  moveHeader,
  updateHeaders,
  type StickyLayout,
} from "./table-sticky";

export interface TableView {
  root: HTMLElement;
  header: HTMLTableSectionElement | null;
  sticky?: StickyLayout;
  shift: number;
  hadStyle?: boolean;
  frame: HTMLDivElement;
  viewport: HTMLDivElement;
  table: HTMLTableElement;
  number: number;
  hasAnchors: boolean;
  controls?: ReturnType<typeof tableControls>;
  max: number;
  x: number;
  leftEdge: number;
  extra: number;
  watchEnd(row?: HTMLTableRowElement): void;
  measure(): void;
}

const frames = new WeakMap<Element, TableView>();
const selector = '[data-hiranoa-screen="table"]';
const excluded =
  "table,pre,code,svg,math,template,.katex,.viewer-plugin--mermaid,.mermaid-rendered";
const FOCUS_MARGIN = 4;
const NEARBY_MARGIN = "300px 0px";

// 文書が生成した同名のクラスや属性には動作を結び付けない。
export function tableView(target: Element) {
  const frame = target.closest(selector);
  return frame ? frames.get(frame) : undefined;
}

export function isTableControl(target: Element) {
  const view = tableView(target);
  return (
    !!view &&
    (target === view.frame || target === view.viewport || !!view.controls?.bar.contains(target))
  );
}

function updatePosition(view: TableView, x: number) {
  const state = tablePosition(x, view.max);
  view.x = state.x;
  if (view.controls) {
    enableDirection(view.controls.left, state.left);
    enableDirection(view.controls.right, state.right);
  }
}

function scrollToX(view: TableView, x: number) {
  updatePosition(view, x);
  view.viewport.scrollLeft = view.leftEdge + view.x;
}

function collapsed(view: TableView) {
  return view.frame.closest("details:not([open])");
}

function readX(view: TableView) {
  const { viewport, max, leftEdge } = view;
  // 幅変更によるブラウザー側の一時的な補正は次の計測で扱う。
  if (
    collapsed(view) ||
    !viewport.clientWidth ||
    viewport.scrollWidth - viewport.clientWidth !== max
  )
    return;
  updatePosition(view, viewport.scrollLeft - leftEdge);
}

function firstLineRect(parts: HTMLElement[]) {
  for (const part of parts)
    for (const rect of part.getClientRects()) if (rect.width && rect.height) return rect;
}

// 複数の要素にまたがる一致も一つの範囲として扱う。表の列の順序は変えない。
export function revealInTable(
  view: TableView,
  parts: HTMLElement[],
  margin: number,
  quote?: DOMRect
) {
  if (!view.max) return;
  const box = view.viewport.getBoundingClientRect();
  const bounds = quote ?? parts[0].getBoundingClientRect();
  let { left, right } = bounds;
  for (const part of parts.slice(1)) {
    const rect = part.getBoundingClientRect();
    if (!rect.width) continue;
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
  }
  // 折り返しで続きの行が左へ戻る場合、外接矩形の左端と読み始めは一致しない。
  const start = right - left > box.width ? (quote ?? firstLineRect(parts) ?? bounds) : undefined;
  const delta = revealOffset(
    box,
    { left, right },
    margin,
    getComputedStyle(parts[0]).direction === "rtl",
    start
  );
  if (delta) {
    readX(view);
    scrollToX(view, view.x + delta);
  }
  return start;
}

// 縦に見えている列名はその場で読む。欠けた場合だけ見出し全体の通常位置に戻る。
export function revealTableHeader(
  view: TableView,
  target: Element,
  rect: DOMRect,
  margin: number,
  behavior: "instant" | "smooth"
) {
  const { header, root } = view;
  if (!header?.contains(target)) return false;
  const top = root.getBoundingClientRect().top + root.clientTop;
  const visible =
    rect.top >= coveredTop(view, top, target) + margin &&
    rect.bottom <= top + root.clientHeight - margin;
  if (!visible) {
    const layout = layoutAt(view, root.clientHeight);
    const y = layout.head ? header.getBoundingClientRect().top : rect.top;
    root.scrollTo({ top: root.scrollTop + y - view.shift - top - layout.bar - margin, behavior });
  }
  return true;
}

export function tableInset(view: TableView, top: number) {
  const layout = layoutAt(view, view.root.clientHeight);
  return endReached(view, top, layout) ? 0 : layout.bar + layout.head;
}

// 表のセルに直接移動するときは、列見出しと操作バーの補正を 1 回だけ行う。
export function revealTableTarget(
  target: Element,
  mode: "anchor" | "instant-anchor" | "annotation" | "focus",
  range?: Range
) {
  const view = tableView(target);
  if (!view || !view.table.contains(target) || !target.closest("tr,thead,tbody,tfoot"))
    return false;
  const { root } = view;
  if (mode !== "focus" && target instanceof HTMLElement && !revealHeading(root, target))
    return true;
  view.measure();
  // セルが画面より大きい場合も注釈の引用を先頭から読めるようにする。
  const quote = range && [...range.getClientRects()].find((rect) => rect.width && rect.height);
  if (target instanceof HTMLElement) revealInTable(view, [target], FOCUS_MARGIN, quote);
  const rect = quote ?? target.getBoundingClientRect();
  const behavior = mode === "anchor" ? "smooth" : "instant";
  if (revealTableHeader(view, target, rect, mode === "focus" ? FOCUS_MARGIN : 0, behavior))
    return true;
  const top = root.getBoundingClientRect().top + root.clientTop;
  const bottom = top + root.clientHeight - FOCUS_MARGIN;
  if (mode === "focus") {
    const start = coveredTop(view, top, target) + FOCUS_MARGIN;
    if (rect.top < start) {
      // 押し上げ中から直前の行へ戻ると、移動後には追従部分が全高に戻る。
      const inset = tableInset(view, rect.top - FOCUS_MARGIN);
      root.scrollTop += rect.top - top - inset - FOCUS_MARGIN;
    } else if (rect.bottom > bottom && rect.height < bottom - start)
      root.scrollTop += rect.bottom - bottom;
  } else {
    const inset = tableInset(view, rect.top) + FOCUS_MARGIN;
    const y =
      mode === "annotation" ? Math.max(inset, (root.clientHeight - rect.height) / 2) : inset;
    root.scrollTo({ top: root.scrollTop + rect.top - top - y, behavior });
  }
  return true;
}

function setControls(view: TableView, locale: Locale, lifetime: AbortSignal) {
  const { frame, viewport, controls } = view;
  if (view.max > 0 && !controls) {
    const next = tableControls(locale, view.number);
    frame.prepend(next.bar);
    viewport.setAttribute("role", "group");
    viewport.setAttribute("aria-label", next.name);
    viewport.tabIndex = 0;
    view.controls = next;
  } else if (!view.max && controls) {
    const focused =
      controls.bar.contains(document.activeElement) || viewport === document.activeElement;
    viewport.removeAttribute("role");
    viewport.removeAttribute("aria-label");
    viewport.removeAttribute("tabindex");
    viewport.style.removeProperty("--table-bar-height");
    viewport.style.marginTop = "";
    controls.bar.style.marginBottom = "";
    if (focused) focusReadingTarget(viewport, lifetime);
    controls.bar.remove();
    view.controls = undefined;
  }
}

function extend(view: TableView, extra: number) {
  view.extra = extra;
  view.viewport.style.marginRight = extra ? `-${extra}px` : "";
}

// 子で interactivity:auto に戻しても無効な祖先の下ではクリックを受け取れない。
function inertAncestor(frame: HTMLElement, root: HTMLElement) {
  for (let node = frame.parentElement; node && node !== root; node = node.parentElement) {
    if (inert(node)) return true;
  }
  return false;
}

// 表ごとにレイアウトを確定させず、通常幅の計測、余白の利用、操作部の反映の順でまとめる。
function measureWidths(root: HTMLElement, views: TableView[]) {
  const rightSpace = parseFloat(getComputedStyle(root).paddingRight) || 0;
  for (const view of views) if (view.extra) extend(view, 0);
  const sizes = views.flatMap((view) => {
    const { frame, viewport } = view;
    const size = tableWidth(
      viewport.clientWidth,
      viewport.scrollWidth,
      frame.parentElement === root ? rightSpace : 0
    );
    if (!size) return [];
    const overflow = !!(size.max || size.extra);
    if (overflow && inertAncestor(frame, root))
      return [{ view, max: 0, extra: 0, rtl: false, passThrough: false, inert: true }];
    const rtl = overflow && getComputedStyle(viewport).direction === "rtl";
    const passThrough = overflow && getComputedStyle(frame).pointerEvents === "none";
    return [{ view, ...size, rtl, passThrough, inert: false }];
  });
  for (const { view, extra } of sizes) if (extra) extend(view, extra);
  // 幅を % で指定した表では、領域を広げると表自体も広がることがある。
  // その場合は元の幅と元の超過量を使う。
  const failed = sizes.filter(
    ({ view, extra }) => extra && view.viewport.scrollWidth > view.viewport.clientWidth
  );
  for (const item of failed) {
    extend(item.view, 0);
    item.max = item.extra;
  }
  return sizes;
}

function measureTables(
  root: HTMLElement,
  views: TableView[],
  locale: Locale,
  lifetime: AbortSignal,
  nearby?: ReadonlySet<TableView>
) {
  const height = root.clientHeight;
  if (!root.clientWidth || !height) return;
  const sizes = measureWidths(root, views);
  const moving: TableView[] = [];
  const rightToLeft: TableView[] = [];
  for (const { view, max, rtl, passThrough, inert } of sizes) {
    view.viewport.classList.toggle("inert-table", inert);
    // 独自配置の有無をアプリの補正がない状態でまとめて測り直す。
    if (view.shift) moveHeader(view, 0);
    if (!max && !view.max) continue;
    view.viewport.classList.toggle("preserve-pointer-none", !!max && passThrough);
    if (!rtl || !max) view.leftEdge = 0;
    else if (view.max !== max || !view.leftEdge) rightToLeft.push(view);
    view.max = max;
    setControls(view, locale, lifetime);
    updatePosition(view, view.x);
    if ((rtl && max) || view.x) moving.push(view);
  }
  // RTL の右端は通常 0。WebView2 は小数幅で右端を 1px ずらすことがある。
  // 丸めの誤差で端のボタンが有効なままにならないよう、範囲が変わった時だけ原点を測る。
  for (const view of rightToLeft) view.viewport.scrollLeft = view.max;
  for (const view of rightToLeft) view.leftEdge = view.viewport.scrollLeft - view.max;
  // 画面外でも横幅と操作バーは確定する。セルごとの配置・入力判定は表示直前に行う。
  const layouts = sizes.map(({ view }) =>
    measureSticky(view, height, !!view.header && !!nearby && !nearby.has(view))
  );
  sizes.forEach(({ view }, i) => applySticky(view, layouts[i]));
  for (const view of moving) view.viewport.scrollLeft = view.leftEdge + view.x;
}

// キーを押した直後の scroll 通知よりも先に連打される場合も、直近の実位置から進める。
function step(view: TableView, direction: -1 | 1) {
  readX(view);
  const button = direction < 0 ? view.controls?.left : view.controls?.right;
  if (!button || button.hasAttribute("aria-disabled")) return;
  scrollToX(view, tableStep(view.x, view.viewport.clientWidth, view.max, direction));
}

function listen(
  root: HTMLElement,
  interrupt: () => void,
  signal: AbortSignal,
  suspended: () => boolean
) {
  const options = { signal, capture: true };
  function activate(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    // Enter や支援技術で閉じた場合も、検索の予約が折りたたみを開き直さないようにする。
    if (
      event.type === "click" &&
      event.target.closest("details[open] > summary")?.parentElement?.querySelector(selector)
    )
      interrupt();
    const view = tableView(event.target);
    if (!view || !isTableControl(event.target)) return;
    // 無効方向、余白、アイコンからも祖先のリンクを開かせない。
    event.preventDefault();
    event.stopPropagation();
    if (event.type !== "click" || !view.controls) return;
    const { left, right } = view.controls;
    const direction = left.contains(event.target) ? -1 : right.contains(event.target) ? 1 : 0;
    if (direction) {
      interrupt();
      step(view, direction);
    }
  }
  root.addEventListener("click", activate, options);
  root.addEventListener("auxclick", activate, options);
  root.addEventListener("contextmenu", activate, options);
  root.addEventListener(
    "focusin",
    (event) => {
      // 既に表示中の本文への移動で、セルの端やリンクを追い直さない。
      if (event.target instanceof HTMLElement && !isReadingTarget(event.target))
        revealTableTarget(event.target, "focus");
    },
    { signal }
  );
  root.addEventListener(
    "keydown",
    (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.metaKey ||
        !(event.target instanceof Element)
      )
        return;
      const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      if (!direction) return;
      const view = tableView(event.target);
      if (!view?.controls) return;
      if (event.target === view.viewport) interrupt();
      else if (event.target === view.controls.left || event.target === view.controls.right) {
        event.preventDefault();
        interrupt();
        step(view, direction);
      }
    },
    { signal }
  );
  root.addEventListener(
    "scroll",
    (event) => {
      if (!(event.target instanceof Element) || event.target === root || suspended()) return;
      const view = tableView(event.target);
      if (view && view.viewport === event.target) readX(view);
    },
    options
  );
}

/** 表ノードを再生成せず、描画中の本文だけに横移動と見出しの追従を追加する。 */
export function setupTableScroll(root: HTMLElement, locale: Locale, interrupt: () => void) {
  const tables = [...root.querySelectorAll("table")].filter(
    (table) =>
      table instanceof HTMLTableElement &&
      !table.parentElement?.closest(excluded) &&
      !tableView(table)
  );
  if (!tables.length) return;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const media = window.matchMedia?.("print");
  let printing = false;
  let waitingForDialog: MutationObserver | undefined;
  const suspended = () => printing || !!media?.matches || !!waitingForDialog;
  const targets = new Map<Element, TableView>();
  const pending = new Set<TableView>();
  let frameId = 0;
  const views: TableView[] = tables.map((table, index) => {
    const frame = document.createElement("div");
    frame.dataset.hiranoaScreen = "table";
    const viewport = document.createElement("div");
    viewport.className = "table-scroll-area";
    table.before(frame);
    frame.append(viewport);
    viewport.append(table);
    let observedRow: HTMLTableRowElement | undefined;
    const view: TableView = {
      root,
      header: table.tHead,
      shift: 0,
      frame,
      viewport,
      table,
      number: index + 1,
      hasAnchors: table.hasAttribute("id") || !!table.querySelector("[id]"),
      x: 0,
      max: 0,
      leftEdge: 0,
      extra: 0,
      // 固定高の表では行の配分だけが変わる。非表示の末尾行を除き、計測した行を監視する。
      watchEnd(row) {
        if (observedRow === row) return;
        if (observedRow) {
          resize.unobserve(observedRow);
          targets.delete(observedRow);
        }
        observedRow = row;
        if (row) {
          targets.set(row, view);
          resize.observe(row);
        }
      },
      measure: () => {
        if (measure([view], true)) updateHeaders(root, [view]);
      },
    };
    frames.set(frame, view);
    targets.set(frame, view);
    targets.set(table, view);
    for (const target of [view.header, table.tFoot, table.caption])
      if (target) targets.set(target, view);
    return view;
  });
  function measure(batch: TableView[], immediate = false) {
    if (signal.aborted || suspended()) return;
    // ライトボックスやセッション復元中の inert は本文全体に継承される。
    // この間は列を記録し直さず、解除時に寸法の変化がなくても一度測り直す。
    const inactive = root.closest("[inert]");
    if (inactive) {
      waitingForDialog = new MutationObserver(() => {
        waitingForDialog?.disconnect();
        waitingForDialog = undefined;
        scheduleAll();
      });
      waitingForDialog.observe(inactive, { attributeFilter: ["inert"] });
      return;
    }
    const owned = batch.filter(
      (view) =>
        root.contains(view.frame) && view.table.parentElement === view.viewport && !collapsed(view)
    );
    if (owned.length) measureTables(root, owned, locale, signal, immediate ? undefined : near);
    return true;
  }
  const near = new Set<TableView>();
  function schedule() {
    if (signal.aborted || frameId || suspended()) return;
    frameId = requestAnimationFrame(() => {
      frameId = 0;
      const batch = [...pending];
      pending.clear();
      if (measure(batch)) updateHeaders(root, near);
    });
  }
  function scheduleAll() {
    for (const view of views) pending.add(view);
    schedule();
  }
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target === root) return scheduleAll();
      const view = targets.get(target);
      if (view) pending.add(view);
    }
    schedule();
  });
  listen(root, interrupt, signal, suspended);

  const withHeads = views.filter((view) => view.header);
  let intersections: IntersectionObserver | undefined;
  let styles: MutationObserver | undefined;
  if (withHeads.length) {
    // 本文の縦移動では近くの表だけを扱う。横移動はバブリングしない。
    root.addEventListener("scroll", schedule, { signal, passive: true });
    if (typeof IntersectionObserver !== "undefined") {
      intersections = new IntersectionObserver(
        (entries) => {
          if (signal.aborted) return;
          for (const entry of entries) {
            const view = targets.get(entry.target);
            if (!view) continue;
            if (entry.isIntersecting) {
              near.add(view);
              if (view.sticky?.deferred) pending.add(view);
            } else {
              near.delete(view);
              if (!suspended()) moveHeader(view, 0);
            }
          }
          schedule();
        },
        { root, rootMargin: NEARBY_MARGIN }
      );
      // 初回の通知前に表示中の表を準備し、復元直後のちらつきを避ける。
      const bounds = root.getBoundingClientRect();
      for (const view of withHeads) {
        const box = view.frame.getBoundingClientRect();
        if (box.bottom >= bounds.top && box.top <= bounds.bottom) near.add(view);
        intersections.observe(view.frame);
      }
    } else for (const view of withHeads) near.add(view);
    // セルの寸法を変えずに配置や入力だけを変えるユーザー CSS にも対応する。
    styles = new MutationObserver((records) => {
      if (
        records.some((record) =>
          [...record.addedNodes, ...record.removedNodes].some(
            (node) => node instanceof HTMLStyleElement && node.id.startsWith("custom-user-css")
          )
        )
      )
        scheduleAll();
    });
    styles.observe(document.head, { childList: true });
    document.fonts?.addEventListener("loadingdone", scheduleAll, { signal });
  }
  // WebView2 では閉じた details 内でも寸法が残る。再表示時にサイズが変わらなくても測り直す。
  root.addEventListener(
    "toggle",
    (event) => {
      if (!(event.target instanceof HTMLDetailsElement) || !event.target.open) return;
      for (const frame of event.target.querySelectorAll(selector)) {
        const view = frames.get(frame);
        if (view) pending.add(view);
      }
      if (pending.size) schedule();
    },
    { capture: true, signal }
  );
  window.addEventListener(
    "beforeprint",
    () => {
      if (!suspended()) for (const view of views) if (view.max) readX(view);
      printing = true;
    },
    { signal }
  );
  function resume() {
    printing = false;
    scheduleAll();
  }
  window.addEventListener("afterprint", resume, { signal });
  media?.addEventListener(
    "change",
    () => {
      if (!media.matches) resume();
    },
    { signal }
  );
  resize.observe(root, { box: "border-box" });
  for (const target of targets.keys()) resize.observe(target);
  if (measure(views) && near.size) updateHeaders(root, near);
  return {
    current: () => root.contains(views[0].frame),
    destroy() {
      lifetime.abort();
      waitingForDialog?.disconnect();
      resize.disconnect();
      intersections?.disconnect();
      styles?.disconnect();
      near.clear();
      cancelAnimationFrame(frameId);
      pending.clear();
      for (const view of views) {
        const { frame, viewport, table } = view;
        moveHeader(view, 0);
        frames.delete(frame);
        if (root.contains(frame) && table.parentElement === viewport) frame.replaceWith(table);
      }
    },
  };
}
