const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const ellipsis = "…";
const hoverDelay = 350;
const minSideWidth = 240;

/** ゼロ幅文字が連続する場合も計測回数を抑えるため、書記素の境界で二分探索する。 */
export function shortenName(name: string, width: number, measure: (text: string) => number) {
  if (measure(name) <= width) return;
  const parts = graphemes.segment(name);
  const half = (width - measure(ellipsis)) / 2;
  let low = 0;
  let high = name.length;
  while (low < high) {
    const part = parts.containing(Math.floor((low + high) / 2))!;
    if (measure(name.slice(part.index)) <= half) high = part.index;
    else low = part.index + part.segment.length;
  }
  let tail = name.slice(low);
  const dot = name.lastIndexOf(".");
  // 拡張子直前の識別文字を含められるなら、末尾に半分以上を割く。
  if (dot > 0 && dot <= low) {
    const suffix = name.slice(parts.containing(dot - 1)!.index);
    const first = parts.containing(0)!.segment;
    if (measure(first + ellipsis + suffix) <= width) tail = suffix;
  }
  if (!tail) {
    const last = parts.containing(name.length - 1)!.segment;
    if (measure(ellipsis + last) <= width) tail = last;
  }
  // 先頭から少なくとも一つの書記素を省略した範囲で、残りの幅を使う。
  high = parts.containing(name.length - tail.length - 1)?.index ?? 0;
  low = 0;
  while (low < high) {
    const part = parts.containing(Math.floor((low + high) / 2))!;
    const end = part.index + part.segment.length;
    if (measure(name.slice(0, end) + ellipsis + tail) <= width) low = end;
    else high = part.index;
  }
  return name.slice(0, low) + ellipsis + tail;
}

let canvas: CanvasRenderingContext2D | null | undefined;
const changes = new WeakMap<Element, (width: number) => void>();
let resize: ResizeObserver;
let visible: IntersectionObserver;

export function observeName(
  label: HTMLElement,
  name: string,
  path: string | undefined,
  render: (short?: string) => void,
  signal: AbortSignal
) {
  if (typeof IntersectionObserver === "undefined" || typeof ResizeObserver === "undefined") return;
  resize ??= new ResizeObserver((entries) => {
    for (const entry of entries) changes.get(entry.target)?.(entry.contentRect.width);
  });
  visible ??= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && changes.has(target)) resize.observe(target);
      else resize.unobserve(target);
    }
  });

  const row = label.closest<HTMLElement>("[data-tree-row], [data-tab-drag-handle]")!;
  const owner = path === undefined ? row.closest<HTMLElement>('[role="treeitem"]')! : row;
  let truncated = false;
  let hover: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  function close() {
    clearTimeout(hover);
    cancelAnimationFrame(frame);
    if (current?.row === row) current.close();
  }
  function show() {
    if (truncated || path !== undefined) showName(row, owner, path ?? name);
  }
  function focus() {
    // 行やタブを画面内へ戻す自動スクロールが終わってから位置を決める。
    close();
    frame = requestAnimationFrame(() => {
      if (owner.matches(":focus-visible")) show();
    });
  }
  changes.set(label, (width) => {
    if (!width) return;
    let short: string | undefined;
    if (label.scrollWidth > label.clientWidth) {
      if (canvas === undefined) canvas = document.createElement("canvas").getContext("2d");
      if (canvas) {
        const style = getComputedStyle(label);
        canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        short = shortenName(name, width, (text) => canvas!.measureText(text).width);
      }
    }
    truncated = !!short || label.scrollWidth > label.clientWidth;
    render(short);
    if (document.activeElement === owner) focus();
    else close();
  });
  visible.observe(label);
  owner.addEventListener("focus", focus, { signal });
  owner.addEventListener("blur", close, { signal });
  row.addEventListener(
    "pointerenter",
    (event) => {
      if (event.buttons || event.pointerType === "touch" || current?.row === row) return;
      const focused = document.activeElement;
      hover = setTimeout(() => {
        if (document.activeElement === focused && row.matches(":hover")) show();
      }, hoverDelay);
    },
    { signal }
  );
  row.addEventListener(
    "pointerleave",
    (event) => {
      if (event.relatedTarget !== current?.tip && !owner.matches(":focus-visible")) close();
      else clearTimeout(hover);
    },
    { signal }
  );
  row.addEventListener("pointerdown", close, { signal });
  signal.addEventListener("abort", () => {
    close();
    changes.delete(label);
    visible.unobserve(label);
    resize.unobserve(label);
  });
}

let current: { row: HTMLElement; tip: HTMLElement; close: () => void } | undefined;

function showName(row: HTMLElement, owner: HTMLElement, text: string) {
  current?.close();
  const bounds = row.getBoundingClientRect();
  if (bounds.bottom <= 0 || bounds.top >= innerHeight || !bounds.width) return;
  const tip = document.createElement("div");
  tip.dataset.fullName = "";
  tip.tabIndex = -1;
  tip.setAttribute("aria-hidden", "true");
  tip.className =
    "fixed z-40 w-max max-w-[min(36rem,100vw)] overflow-auto rounded border bg-popover px-2 py-1 text-sm whitespace-pre-wrap text-popover-foreground shadow-md [overflow-wrap:anywhere] print:hidden";
  tip.textContent = text;
  document.body.append(tip);
  const beside = owner !== row && innerWidth - bounds.right >= minSideWidth;
  if (beside) {
    tip.style.maxWidth = `min(36rem, ${innerWidth - bounds.right}px)`;
    tip.style.maxHeight = "100vh";
    tip.style.left = `${bounds.right}px`;
    tip.style.top = `${Math.max(0, Math.min(bounds.top, innerHeight - tip.offsetHeight))}px`;
  } else {
    const below = innerHeight - bounds.bottom;
    const above = below < tip.offsetHeight && bounds.top > below;
    tip.style.maxHeight = `${above ? bounds.top : below}px`;
    tip.style.left = `${Math.max(0, Math.min(bounds.left, innerWidth - tip.offsetWidth))}px`;
    tip.style.top = `${above ? bounds.top - tip.offsetHeight : bounds.bottom}px`;
  }

  const lifetime = new AbortController();
  const options = { capture: true, signal: lifetime.signal };
  function close() {
    lifetime.abort();
    tip.remove();
    current = undefined;
  }
  current = { row, tip, close };
  if (row !== owner) {
    // 監視中の一覧更新では、同じ行にフォーカスを保ったまま位置だけが変わる。
    const move = new MutationObserver(close);
    move.observe(owner, { attributeFilter: ["data-tree-index"] });
    lifetime.signal.addEventListener("abort", () => move.disconnect());
  }
  tip.addEventListener("mousedown", (event) => event.preventDefault(), options);
  tip.addEventListener(
    "pointerleave",
    (event) => {
      if (!(event.relatedTarget instanceof Node && row.contains(event.relatedTarget))) close();
    },
    options
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (
        (event.key === "PageDown" || event.key === "PageUp") &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.target === owner &&
        tip.scrollHeight > tip.clientHeight
      ) {
        event.preventDefault();
        event.stopPropagation();
        // 改ページの境界で行が欠けないように、前の末尾を少し重ねる。
        tip.scrollTop += (event.key === "PageDown" ? 1 : -1) * tip.clientHeight * 0.8;
      } else if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.key === "F10" ||
        event.key === "ContextMenu"
      )
        close();
    },
    options
  );
  window.addEventListener(
    "scroll",
    (event) => {
      if (event.target !== tip) close();
    },
    options
  );
  window.addEventListener("resize", close, options);
  window.addEventListener("focusin", close, options);
  window.addEventListener("blur", close, { signal: lifetime.signal });
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target !== tip) close();
    },
    options
  );
}
