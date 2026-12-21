import { endSpace, headerShift, stickyHeights } from "./table-layout";
import type { TableView } from "./table-scroll";

export function inert(element: Element, style = getComputedStyle(element)) {
  return element.hasAttribute("inert") || style.getPropertyValue("interactivity") === "inert";
}

function passesInput(element: Element, style = getComputedStyle(element)) {
  return inert(element, style) || style.pointerEvents === "none";
}

function transformed(style: CSSStyleDeclaration) {
  const zoom = style.getPropertyValue("zoom");
  return (
    (zoom && zoom !== "1" && zoom !== "normal") ||
    ["transform", "translate", "rotate", "scale"].some((property) => {
      const value = style.getPropertyValue(property);
      return value && value !== "none";
    })
  );
}

// 透明なフィルターやマスクでは opacity が 1 でもクリック領域だけが残り得る。
function ordinaryBox(element: Element, display: string, style = getComputedStyle(element)) {
  return (
    style.display === display &&
    (!style.position || style.position === "static") &&
    (!style.top || style.top === "auto") &&
    style.visibility !== "hidden" &&
    style.visibility !== "collapse" &&
    (!style.opacity || Number(style.opacity) === 1) &&
    (!style.mixBlendMode || style.mixBlendMode === "normal") &&
    !transformed(style) &&
    !["filter", "mask-image", "clip-path"].some((property) => {
      const value = style.getPropertyValue(property);
      return value && value !== "none";
    }) &&
    !passesInput(element, style)
  );
}

// 横移動の有無によらず、入力が背後へ抜ける表や独自に配置された見出しを動かさない。
function movable(view: TableView, head: HTMLTableSectionElement) {
  const style = getComputedStyle(head);
  if (
    head.style.position ||
    head.style.top ||
    head.hasAttribute("data-hiranoa-screen") ||
    head.style.getPropertyPriority("background-color") ||
    head.style.getPropertyPriority("background-clip") ||
    // 背景色や位置の遷移中は、見えている行とクリック先が一致しない。
    (style.transitionDuration && style.transitionDuration !== "0s") ||
    (style.transitionDelay && style.transitionDelay !== "0s") ||
    !ordinaryBox(head, "table-header-group", style)
  )
    return false;
  // 変形後の画面座標と top の座標系が違うと、補正がフレームごとに振動する。
  for (let node: HTMLElement | null = view.table; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (passesInput(node, style) || transformed(style)) return false;
    if (node === view.root) break;
  }
  let visible = false;
  for (const row of head.rows) {
    const rowStyle = getComputedStyle(row);
    if (rowStyle.display === "none") continue;
    if (!ordinaryBox(row, "table-row", rowStyle)) return false;
    for (const cell of row.cells) {
      const cellStyle = getComputedStyle(cell);
      if (cellStyle.display === "none") continue;
      if (!ordinaryBox(cell, "table-cell", cellStyle)) return false;
      visible = true;
    }
  }
  return visible;
}

function lastRow(table: HTMLTableElement, dataOnly: boolean) {
  const rows = table.rows;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (dataOnly && row.parentElement?.tagName !== "TBODY") continue;
    const rect = row.getBoundingClientRect();
    if (
      rect.height &&
      (!dataOnly || !["hidden", "collapse"].includes(getComputedStyle(row).visibility))
    )
      return { row, rect };
  }
}

export function measureSticky(view: TableView, height: number, deferred = false) {
  const { table, viewport, controls } = view;
  const header = deferred ? null : view.header;
  const bar = controls?.bar;
  const b = bar ? bar.getBoundingClientRect().height || bar.offsetHeight : 0;
  const rect = header?.getBoundingClientRect();
  const c = rect?.height ?? 0;
  // 操作バーがなく、見出し直下の最終行を丸ごと残せるときは移動量が常に 0。
  // 行が高くなったら再判定できるよう、監視だけは残す。
  const data = c ? lastRow(table, true) : undefined;
  if (
    !bar &&
    (!data || (rect && data.rect.top <= rect.bottom - view.shift && data.rect.height <= height - c))
  ) {
    return { bar: 0, head: 0, space: 0, height, row: data?.row, deferred };
  }
  const style = getComputedStyle(table);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 0;
  const fixed = stickyHeights(height, b, c, line);
  let last =
    data && fixed.head && header && (view.shift || movable(view, header)) ? data : undefined;
  if (!last) {
    fixed.head = 0;
    if (fixed.bar) last = lastRow(table, false);
  }
  const box = viewport.getBoundingClientRect();
  const scrollbar = viewport.offsetHeight - viewport.clientHeight;
  const space = last
    ? Math.min(
        box.height,
        endSpace(
          height - fixed.bar - fixed.head,
          line,
          last.rect.height,
          Math.max(scrollbar, box.bottom - last.rect.bottom)
        )
      )
    : scrollbar;
  return { ...fixed, height, space, row: last?.row, deferred };
}

export type StickyLayout = ReturnType<typeof measureSticky>;

// 検索欄を閉じた場合の高さも、スクロールやスタイル変更なしで照合する。
export function layoutAt(view: TableView, height: number) {
  return view.sticky?.height === height && !view.sticky.deferred
    ? view.sticky
    : measureSticky(view, height);
}

export function endReached(view: TableView, top: number, layout: StickyLayout) {
  return layout.space > 0 && top >= view.frame.getBoundingClientRect().bottom - layout.space - 0.5;
}

// 操作バーと見出しが上端から連続して覆う部分だけを使う。見出し自身にはバーだけ。
export function coveredTop(view: TableView, top: number, target: Element) {
  const frame = view.frame.getBoundingClientRect();
  if (frame.top > top + 0.5) return top;
  const { bar, head, space } = layoutAt(view, view.root.clientHeight);
  if (
    head &&
    view.header &&
    !view.header.contains(target) &&
    view.header.getBoundingClientRect().top - view.shift <= top + bar + 0.5
  )
    return Math.max(top, Math.min(top + bar + head, frame.bottom - space));
  const control = view.controls?.bar;
  return control?.classList.contains("is-sticky")
    ? Math.max(top, control.getBoundingClientRect().bottom)
    : top;
}

// 位置の照合には E、操作バーの余白にだけ E − C を使う。
export function applySticky(view: TableView, layout: StickyLayout) {
  view.sticky = layout;
  view.watchEnd(layout.row);
  if (!view.controls) return;
  const { bar } = view.controls;
  const margin = layout.bar ? `${layout.space + layout.head}px` : "";
  bar.classList.toggle("is-sticky", !!layout.bar);
  if (bar.style.marginBottom !== margin) {
    bar.style.marginBottom = margin;
    view.viewport.style.marginTop = margin ? "-" + margin : "";
  }
  const value = layout.bar && view.hasAnchors ? `${layout.bar}px` : "";
  if (view.viewport.style.getPropertyValue("--table-bar-height") !== value)
    view.viewport.style.setProperty("--table-bar-height", value);
}

// 画面だけで有効な指定を元の見出しに付ける。文書の class、ID、セルには触れない。
export function moveHeader(view: TableView, shift: number) {
  const head = view.header;
  if (!head || view.shift === shift) return;
  if (shift) {
    if (!view.shift) {
      view.hadStyle = head.hasAttribute("style");
      head.dataset.hiranoaScreen = "table-head";
    }
    // 文書内の CSS から参照できる継承変数に移動量を渡さない。
    head.style.top = `${shift}px`;
  } else {
    delete head.dataset.hiranoaScreen;
    head.style.removeProperty("top");
    if (!view.hadStyle && !head.style.length) head.removeAttribute("style");
  }
  view.shift = shift;
}

export function shiftAt(view: TableView, top: number) {
  const { header } = view;
  if (!header) return 0;
  const sticky = layoutAt(view, view.root.clientHeight);
  if (!sticky.head) return 0;
  const normal = header.getBoundingClientRect().top - view.shift - top;
  const end = view.frame.getBoundingClientRect().bottom - sticky.space - top;
  return headerShift(normal, end, sticky.bar, sticky.head);
}

export function updateHeaders(root: HTMLElement, views: Iterable<TableView>) {
  const top = root.getBoundingClientRect().top + root.clientTop;
  const changes: [TableView, number][] = [];
  for (const view of views) {
    if ((!view.sticky?.head && !view.shift) || !root.contains(view.frame)) continue;
    const shift = shiftAt(view, top);
    if (shift !== view.shift) changes.push([view, shift]);
  }
  for (const [view, shift] of changes) moveHeader(view, shift);
}
