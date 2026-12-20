import { focusReadingTarget } from "$lib/actions/focus-trap";
import type { Locale } from "$lib/i18n/index.svelte";
import { enableDirection, tableControls } from "./table-controls";
import { revealOffset, tablePosition, tableStep, tableWidth } from "./table-layout";

interface TableView {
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
  endSpace: number;
  watchEnd(row?: HTMLTableRowElement): void;
  measure(): void;
}

const frames = new WeakMap<Element, TableView>();
const selector = '[data-hiranoa-screen="table"]';
const excluded =
  "table,pre,code,svg,math,template,.katex,.viewer-plugin--mermaid,.mermaid-rendered";
const FOCUS_MARGIN = 4;

// 文書が生成した同名のクラスや属性には動作を結び付けない。
export function tableView(target: Element) {
  const frame = target.closest(selector);
  return frame ? frames.get(frame) : undefined;
}

// ここから下は操作バーが追従を終えるため、全高分の補正を必要としない。
export function atTableEnd(view: TableView, top: number) {
  return (
    view.endSpace > 0 && top >= view.frame.getBoundingClientRect().bottom - view.endSpace - 0.5
  );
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
export function revealInTable(view: TableView, parts: HTMLElement[], margin: number) {
  if (!view.max) return;
  const box = view.viewport.getBoundingClientRect();
  const bounds = parts[0].getBoundingClientRect();
  let { left, right } = bounds;
  for (const part of parts.slice(1)) {
    const rect = part.getBoundingClientRect();
    if (!rect.width) continue;
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
  }
  // 折り返しで続きの行が左へ戻る場合、外接矩形の左端と読み始めは一致しない。
  const start = right - left > box.width ? (firstLineRect(parts) ?? bounds) : undefined;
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

function revealFocus(root: HTMLElement, target: HTMLElement) {
  const view = tableView(target);
  if (!view?.controls || !view.table.contains(target)) return;
  revealInTable(view, [target], FOCUS_MARGIN);
  const rect = target.getBoundingClientRect();
  const frame = root.getBoundingClientRect();
  const top = Math.max(frame.top, view.controls.bar.getBoundingClientRect().bottom) + FOCUS_MARGIN;
  if (rect.top < top) root.scrollTop += rect.top - top;
  else if (rect.bottom > frame.bottom - FOCUS_MARGIN && rect.height < frame.bottom - top)
    root.scrollTop += rect.bottom - frame.bottom + FOCUS_MARGIN;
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
    setEndSpace(view);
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
    if (
      node.hasAttribute("inert") ||
      getComputedStyle(node).getPropertyValue("interactivity") === "inert"
    )
      return true;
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

// 最終行自体の高さで判定し、下側のキャプションや標準バーは常に確保する。
function tableEnd({ table, viewport }: TableView, available: number, line: number) {
  const box = viewport.getBoundingClientRect();
  const scrollbar = viewport.offsetHeight - viewport.clientHeight;
  const rows = table.rows;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const rect = row.getBoundingClientRect();
    if (!rect.height) continue;
    const below = Math.max(scrollbar, box.bottom - rect.bottom);
    const keep = rect.height <= available ? rect.height : line;
    return { row, space: Math.min(box.height, below + keep) };
  }
  return { row: undefined, space: scrollbar };
}

function setEndSpace(view: TableView, end?: ReturnType<typeof tableEnd>) {
  view.watchEnd(end?.row);
  const value = end?.space ?? 0;
  if (!view.controls || view.endSpace === value) return;
  view.endSpace = value;
  // 追従の終点だけを変える。子孫に継承せず、表と次の段落の縦位置は保つ。
  view.controls.bar.style.marginBottom = value ? `${value}px` : "";
  view.viewport.style.marginTop = value ? `-${value}px` : "";
}

function measureTables(
  root: HTMLElement,
  views: TableView[],
  locale: Locale,
  lifetime: AbortSignal
) {
  const height = root.clientHeight;
  if (!root.clientWidth || !height) return;
  const sizes = measureWidths(root, views);
  const moving: TableView[] = [];
  const rightToLeft: TableView[] = [];
  for (const { view, max, rtl, passThrough, inert } of sizes) {
    view.viewport.classList.toggle("inert-table", inert);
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
  const bars = sizes.flatMap(({ view }) => {
    const bar = view.controls?.bar;
    if (!bar) return [];
    const style = getComputedStyle(view.table);
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
    const barHeight = bar.offsetHeight;
    const available = height - barHeight;
    const sticky = available >= line;
    const end = sticky ? tableEnd(view, available, line) : undefined;
    return [{ view, bar, sticky, barHeight, end }];
  });
  for (const { view, bar, sticky, barHeight, end } of bars) {
    bar.classList.toggle("is-sticky", sticky);
    setEndSpace(view, end);
    const value = sticky && view.hasAnchors ? `${barHeight}px` : "";
    if (view.viewport.style.getPropertyValue("--table-bar-height") !== value)
      view.viewport.style.setProperty("--table-bar-height", value);
  }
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
      if (event.target instanceof HTMLElement) revealFocus(root, event.target);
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

/** 表ノードを再生成せず、描画中の本文だけに横移動を追加する。 */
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
      frame,
      viewport,
      table,
      number: index + 1,
      hasAnchors: table.hasAttribute("id") || !!table.querySelector("[id]"),
      x: 0,
      max: 0,
      leftEdge: 0,
      extra: 0,
      endSpace: 0,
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
      measure: () => measure([view]),
    };
    frames.set(frame, view);
    targets.set(frame, view);
    targets.set(table, view);
    return view;
  });
  function measure(batch: TableView[]) {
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
    if (owned.length) measureTables(root, owned, locale, signal);
  }
  function schedule() {
    if (signal.aborted || frameId || suspended()) return;
    frameId = requestAnimationFrame(() => {
      frameId = 0;
      const batch = [...pending];
      pending.clear();
      measure(batch);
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
  measure(views);
  return {
    current: () => root.contains(views[0].frame),
    destroy() {
      lifetime.abort();
      waitingForDialog?.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frameId);
      pending.clear();
      for (const { frame, viewport, table } of views) {
        frames.delete(frame);
        if (root.contains(frame) && table.parentElement === viewport) frame.replaceWith(table);
      }
    },
  };
}
