import type { ScrollViewMode } from "$lib/stores/session-ui-state.svelte";
import type { SafeOutlineHeading } from "$lib/types";
import { sessionAnchor, type SessionAnchor } from "$lib/session-anchor";
import { logicalElementId } from "./view-dom";
import { tableView } from "./table-scroll";
import { coveredTop, endReached, layoutAt, shiftAt } from "./table-sticky";

const headings = "h1,h2,h3,h4,h5,h6";
const diagram = ".viewer-plugin--mermaid";
const blocks = headings + ",p,li,dt,dd,blockquote,pre,tr,img," + diagram;
const excluded = "button,svg,math,script,style,template,[hidden],[aria-hidden=true],.katex";
const contextSize = 16;
const provisionalInset = 2;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface Character {
  offset: number;
  before: string;
  after: string;
}

export interface ReadingBlock {
  // ID はペイン共通。blockIndex は節の先頭（見出しを含む）からの順序。
  section: string;
  blockIndex: number;
  tag: string;
  line?: string;
}

interface Anchor extends ReadingBlock {
  blockY: number;
  y: number;
  character?: Character;
  headingText?: string;
  ratio?: number;
}

export interface ReadingPosition {
  top: number;
  heading: string;
  anchor?: Anchor;
  end?: true;
}

export interface Placement {
  top: number;
  provisional?: boolean;
}

interface Block {
  node: HTMLElement;
  section: string;
  blockIndex: number;
}

function kind(node: HTMLElement) {
  return node.matches(diagram) ? "mermaid" : node.tagName;
}

// 検索の mark や強調の区切りは座標に含めない。長いソースも全文を連結しない。
function textMap(block: HTMLElement) {
  const nodes: { node: Text; start: number }[] = [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let length = 0;
  for (let item = walker.nextNode(); item; item = walker.nextNode()) {
    const node = item as Text;
    if (!node.length || node.parentElement?.closest(excluded)) continue;
    nodes.push({ node, start: length });
    length += node.length;
  }

  function at(offset: number) {
    let lo = 0,
      hi = nodes.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (nodes[mid].start <= offset) lo = mid;
      else hi = mid;
    }
    return nodes[lo];
  }

  function slice(start: number, end: number) {
    let part = "";
    for (let pos = Math.max(0, start); pos < Math.min(end, length);) {
      const entry = at(pos);
      const s = entry.node.substringData(pos - entry.start, end - pos);
      part += s;
      pos += s.length;
    }
    return part;
  }

  function rect(offset: number) {
    const { node, start } = at(offset);
    const range = document.createRange();
    range.setStart(node, offset - start);
    range.setEnd(node, offset - start + 1);
    return range.getBoundingClientRect();
  }

  function matches({ offset, before, after }: Character) {
    return (
      offset < length &&
      slice(offset - contextSize, offset) === before &&
      slice(offset, offset + contextSize) === after
    );
  }

  function character(offset: number) {
    return {
      offset,
      before: slice(offset - contextSize, offset),
      after: slice(offset, offset + contextSize),
    };
  }

  return {
    matches,
    inPart(part: HTMLElement) {
      const first = nodes.find(({ node }) => part.contains(node));
      return first && character(first.start);
    },
    character: (offset: number) => (offset < length ? character(offset) : undefined),
    // 一行が非常に長くても、位置の計測は二分探索に限定する。
    firstVisible(top: number, bottom: number) {
      let lo = 0,
        hi = length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (rect(mid).top < top - 0.5) lo = mid + 1;
        else hi = mid;
      }
      // hardbreak 直後の改行や空白だけのノードを飛ばす。
      const first = slice(lo, lo + 128).search(/\S/u);
      if (first < 0) return;
      const candidate = lo + first;
      const start = Math.max(0, candidate - 64);
      const segment = segmenter.segment(slice(start, candidate + 64)).containing(candidate - start);
      const offset = segment ? start + segment.index : candidate;
      const r = rect(offset);
      if (!r.height || r.top < top - 0.5 || r.bottom > bottom + 0.5) return;
      return {
        y: r.top - top,
        character: character(offset),
      };
    },
    locate(character: Character) {
      if (!matches(character)) return;
      const r = rect(character.offset);
      return r.height ? r.top : undefined;
    },
  };
}

function indexBlocks(root: HTMLElement, mode: ScrollViewMode) {
  if (mode !== "rendered") {
    const pre = root.querySelector<HTMLElement>(
      mode === "source" ? "[data-source-content]" : ".safe-mode pre"
    );
    return pre ? [{ node: pre, section: "", blockIndex: 0 }] : [];
  }
  const result: Block[] = [];
  let section = "",
    blockIndex = 0;
  for (const node of root.querySelectorAll<HTMLElement>(blocks)) {
    if (node.closest(excluded) || node.parentElement?.closest("tr," + diagram)) continue;
    if (node.matches(headings)) {
      section = logicalElementId(node);
      blockIndex = 0;
    }
    result.push({ node, section, blockIndex: blockIndex++ });
  }
  return result;
}

function topOf(root: HTMLElement) {
  return root.getBoundingClientRect().top + root.clientTop;
}

function normalBox(node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  // 二分探索では、画面上でデータ行を追い越した見出し行も文書順に戻す。
  const shift = node.parentElement?.tagName === "THEAD" ? tableView(node)?.shift : 0;
  return shift ? new DOMRect(rect.left, rect.top - shift, rect.width, rect.height) : rect;
}

// WebView2 は閉じた details の行にも展開中の矩形を返すことがある。
// 行番号の対応は残し、見えないブロックを現在地の探索だけから除く。
function visibleBox(node: HTMLElement) {
  if (node.checkVisibility?.() === false) return;
  const rect = normalBox(node);
  return rect.height ? rect : undefined;
}

// 高い行の一部だけが見える時は、罫線やセルの余白を読み始めにしない。
function readableRow(row: HTMLElement, top: number, bottom: number) {
  const view = tableView(row);
  if (!view) return true;
  const box = row.getBoundingClientRect();
  if (box.bottom <= top || box.top >= bottom) return false;
  if (box.top >= top && box.bottom <= bottom) return true;
  const { left, right } = view.viewport.getBoundingClientRect();
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim() || node.parentElement?.closest(excluded)) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (
        rect.height &&
        rect.top >= top - 0.5 &&
        rect.bottom <= bottom + 0.5 &&
        rect.left < right &&
        rect.right > left
      )
        return true;
    }
  }
  for (const image of row.querySelectorAll("img,svg,math")) {
    if (image.closest("button")) continue;
    const rect = image.getBoundingClientRect();
    if (rect.bottom > top && rect.top < bottom && rect.left < right && rect.right > left)
      return true;
  }
  return false;
}

function rowTop(row: HTMLElement, top: number) {
  const view = tableView(row);
  if (!view) return top;
  if (view.header?.contains(row) && shiftAt(view, top)) return;
  return coveredTop(view, top, row);
}

// 移動前に別の表が追従していても、復元先の表の寸法だけを使う。
function restoreRow(row: HTMLElement, anchor: Anchor, height: number) {
  const y = anchor.blockY;
  const view = tableView(row);
  if (!view) return y;
  const top = normalBox(row).top;
  const frame = view.frame.getBoundingClientRect();
  const layout = layoutAt(view, height);
  const control = view.controls?.bar;
  const bar =
    height === view.root.clientHeight && control?.classList.contains("is-sticky")
      ? control.getBoundingClientRect().height || layout.bar
      : layout.bar;
  const stickyHeight = bar + (view.header?.contains(row) ? 0 : layout.head);
  // 最終行が追従部分を押し上げた位置では、記録時に残っていた高さだけを戻す。
  const inset = endReached(view, top - y, layout)
    ? Math.min(stickyHeight, anchor.y - y)
    : stickyHeight;
  const distance = top - frame.top;
  if (y < 0 && !readableRow(row, top - y, top - y + height - inset))
    return Math.min(stickyHeight, Math.max(0, distance));
  return y + Math.min(inset, Math.max(0, distance - y));
}

// 1 回の描画につき初回の操作時だけ索引を作る。座標は幅が変わるため毎回測る。
export function readingPositions(
  root: HTMLElement,
  mode: ScrollViewMode,
  outline: SafeOutlineHeading[] = []
) {
  let entries: Block[] | undefined;
  const sections = new Map<string, number>();
  function index() {
    if (!entries) {
      entries = indexBlocks(root, mode);
      entries.forEach((entry, i) => {
        if (entry.blockIndex === 0) sections.set(entry.section, i);
      });
    }
    return entries;
  }

  function find(anchor: ReadingBlock) {
    const list = index();
    const start = sections.get(anchor.section);
    if (start === undefined) return;
    const block = list[start + anchor.blockIndex];
    if (
      block?.section === anchor.section &&
      block.node.dataset.sourceLine === anchor.line &&
      kind(block.node) === anchor.tag &&
      root.contains(block.node)
    )
      return block.node;
  }

  // 画面上端のブロックと、実際にフォーカスした読み始めは異なる。
  function identify(node: HTMLElement): ReadingBlock | undefined {
    const entry = index().find((entry) => entry.node === node);
    if (!entry) return;
    const { section, blockIndex } = entry;
    const block = { section, blockIndex, tag: kind(node), line: node.dataset.sourceLine };
    if (find(block) === node) return block;
  }

  function capture(): ReadingPosition {
    const top = topOf(root);
    const bottom = top + root.clientHeight;
    const scroll = root.scrollTop;
    const list = index();
    let lo = 0,
      hi = list.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      let probe = mid;
      let box = visibleBox(list[probe].node);
      while (!box && probe + 1 < hi) box = visibleBox(list[++probe].node);
      if (box && box.top <= top) lo = probe;
      else hi = mid;
    }
    for (let i = lo; i < list.length; i++) {
      const { node, section, blockIndex } = list[i];
      const r = visibleBox(node);
      if (!r) continue;
      if (r.top >= bottom) break;
      if (r.bottom <= top || !root.contains(node)) continue;
      const tag = kind(node);
      const origin = tag === "TR" ? rowTop(node, top) : top;
      if (origin === undefined || (tag === "TR" && !readableRow(node, origin, bottom))) continue;
      const blockY = r.top - origin;
      const anchor: Anchor = {
        section,
        blockIndex,
        tag,
        line: node.dataset.sourceLine,
        blockY,
        // 表では可読範囲からの距離と本文上端からの距離の両方を残す。
        y: r.top - top,
      };
      let heading = section;
      if (tag === "IMG" || tag === "mermaid") {
        anchor.y = Math.max(0, blockY);
        anchor.ratio = (anchor.y - blockY) / r.height;
      } else if (node.matches(headings)) {
        if (r.top < top - 0.5) continue;
        anchor.headingText = node.textContent?.slice(0, contextSize);
      } else if (tag !== "TR") {
        // 引用や画像を包んだ段落では、中の要素を優先する。
        if (
          list[i + 1] &&
          node.contains(list[i + 1].node) &&
          (node.tagName === "BLOCKQUOTE" || !node.textContent?.trim())
        )
          continue;
        const visible = textMap(node).firstVisible(top, bottom);
        if (!visible && r.top < top && r.bottom < bottom) continue;
        if (visible) {
          Object.assign(anchor, visible);
          if (mode !== "rendered") {
            heading = outline.findLast((h) => h.utf16Offset <= visible.character.offset)?.id ?? "";
          }
        }
      }
      return { top: scroll, heading, anchor };
    }
    return { top: scroll, heading: "" };
  }

  // 目次・検索から読みに来た箇所は、必ずしも表示領域の上端ではない。
  // タグを外してテキストノードを結合しても、ブロック内の文字位置は変わらない。
  function captureTarget(block: HTMLElement, part?: HTMLElement): ReadingPosition | undefined {
    const node = block.closest("tr") ?? block;
    const id = identify(node);
    if (!id) return;
    const top = topOf(root);
    const origin = id.tag === "TR" ? rowTop(node, top) : top;
    // 追従中の列見出し自体は文書中の元の位置へ戻さず、直下の行を保つ。
    if (origin === undefined) return capture();
    const rect = normalBox(node);
    if (rect.bottom <= origin || rect.top >= top + root.clientHeight) return;
    const anchor: Anchor = { ...id, blockY: rect.top - origin, y: rect.top - top };
    if (part && id.tag !== "TR" && !node.matches(headings)) {
      const map = textMap(node);
      const character = map.inPart(part);
      const y = character && map.locate(character);
      if (y === undefined || y < top || y >= top + root.clientHeight) return;
      anchor.character = character;
      anchor.y = y - top;
    }
    return { top: root.scrollTop, heading: id.section, anchor };
  }

  function toSession({ anchor, top }: ReadingPosition, digest: string) {
    if (!anchor || mode !== "rendered" || !top || !find(anchor)) return;
    const start = sections.get(anchor.section)!;
    return sessionAnchor({
      digest,
      block: start + anchor.blockIndex,
      tag: anchor.tag,
      line: anchor.line === undefined ? undefined : Number(anchor.line),
      blockY: anchor.blockY,
      y: anchor.y,
      offset: anchor.character?.offset,
      ratio: anchor.ratio,
      end: root.scrollHeight - root.clientHeight - top <= 1 ? true : undefined,
    });
  }

  function fromSession(
    saved: SessionAnchor | undefined,
    digest: string | undefined,
    top: number
  ): ReadingPosition | undefined {
    if (mode !== "rendered" || !saved || saved.digest !== digest || !top) return;
    const block = index()[saved.block];
    if (
      !block ||
      kind(block.node) !== saved.tag ||
      block.node.dataset.sourceLine !== saved.line?.toString()
    )
      return;
    const { node, section, blockIndex } = block;
    const character =
      saved.offset === undefined ? undefined : textMap(node).character(saved.offset);
    if (saved.offset !== undefined && !character) return;
    return {
      top,
      heading: section,
      end: saved.end,
      anchor: {
        section,
        blockIndex,
        tag: saved.tag,
        line: node.dataset.sourceLine,
        blockY: saved.blockY,
        y: saved.y,
        ratio: saved.ratio,
        character,
      },
    };
  }

  // 非表示ペインの更新でも照合できるよう、ここでは座標を計測しない。
  function matches({ anchor, heading }: ReadingPosition) {
    if (!anchor) return false;
    const node = find(anchor);
    if (!node) return false;
    if (anchor.character) {
      const { offset } = anchor.character;
      if (
        mode !== "rendered" &&
        (outline.findLast((h) => h.utf16Offset <= offset)?.id ?? "") !== heading
      )
        return false;
      return textMap(node).matches(anchor.character);
    }
    return (
      !!anchor.line &&
      !!anchor.headingText &&
      anchor.headingText === node.textContent?.slice(0, contextSize)
    );
  }

  function locate(
    position: ReadingPosition,
    reveal = true,
    height = root.clientHeight
  ): Placement | undefined {
    const { anchor } = position;
    const fallback = { top: position.top };
    if (!anchor) return fallback;
    const node = find(anchor);
    if (!node) return fallback;
    // 展開して読んでいた箇所へ戻る場合は、その箇所を含む折りたたみだけを開く。
    let opened = false;
    for (
      let parent = node.parentElement;
      parent && parent !== root;
      parent = parent.parentElement
    ) {
      if (parent instanceof HTMLDetailsElement && !parent.open) {
        if (!reveal) return;
        parent.open = true;
        opened = true;
      }
    }
    if (opened || (reveal && anchor.tag === "TR" && tableView(node)?.header))
      tableView(node)?.measure();
    if (position.end) return { top: root.scrollHeight - height };
    const r = normalBox(node);
    if (!r.height && anchor.ratio === undefined) return;
    const origin = topOf(root);
    const scroll = root.scrollTop;
    if (anchor.character) {
      const y = textMap(node).locate(anchor.character);
      if (y !== undefined) return { top: scroll + y - origin - anchor.y };
    }
    if (anchor.ratio !== undefined) {
      if (
        !r.height ||
        (anchor.tag === "mermaid" && !node.classList.contains("mermaid-rendered")) ||
        (node instanceof HTMLImageElement && !node.naturalWidth)
      ) {
        // 高さ 0 の枠は scrollTop の丸めで上端のすぐ外に出ると遅延描画が始まらない。
        // 仮移動だけは枠を確実に表示領域内に入れる。確定時には元の y を使う。
        const y = Math.min(root.clientHeight / 2, Math.max(provisionalInset, anchor.y));
        return { top: scroll + r.top - origin - y, provisional: true };
      }
      return { top: scroll + r.top - origin + r.height * anchor.ratio - anchor.y };
    }
    const offset = anchor.tag === "TR" ? restoreRow(node, anchor, height) : anchor.blockY;
    return { top: scroll + r.top - origin - offset };
  }

  function visibleBlock() {
    if (mode !== "rendered") return;
    const { anchor } = capture();
    return anchor && find(anchor);
  }

  function locateReflow(position: ReadingPosition) {
    // 折りたたみは開かない。追従部分は次のフレームの一括計測より先に
    // 高さが必要になるので、読み始めた表だけを再計測する。
    if (position.anchor?.tag === "TR") {
      const row = find(position.anchor);
      if (row) tableView(row)?.measure();
    }
    return locate(position, false);
  }

  return {
    capture,
    captureTarget,
    locateReflow,
    locate,
    matches,
    visibleBlock,
    toSession,
    fromSession,
    identify,
    find,
  };
}
