import { searchSnippet, textRuns, type SearchResultItem } from "./search-text";

export type SearchError = "invalid" | "timeout" | "failure";

export interface HighlightResult {
  marks: HTMLElement[];
  hits: SearchResultItem[];
  fragmentLimited: boolean;
  error: SearchError | null;
  truncated: boolean;
}

export interface MatchRange {
  index: number;
  length: number;
}

export interface TextSearchResponse {
  matches: MatchRange[][];
  error: SearchError | null;
  truncated: boolean;
}

export const MAX_SEARCH_MATCHES = 500;
// One regex hit can cross every inline token in a document. Bound the DOM
// work independently of the logical match count and the worker timeout.
export const MAX_HIGHLIGHT_FRAGMENTS = 2048;
const REGEX_TIMEOUT_MS = 500;

const generatedFragments = new WeakSet<Element>();

/** 既存のハイライトmark要素を取り除きテキストノードに戻す。親ごとに1回だけnormalizeする。 */
export function clearHighlights(container: HTMLElement, generatedOnly = false): void {
  const parents = new Set<Node>();
  container.querySelectorAll("mark.search-match, span.search-match-part").forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    // Preserve author markup (including nested links) that happens to use
    // the same classes. Also accept the legacy single-text mark format.
    if (
      !generatedFragments.has(mark) &&
      (generatedOnly || mark.tagName !== "MARK" || mark.childElementCount)
    )
      return;
    mark.replaceWith(...mark.childNodes);
    parents.add(parent);
  });
  parents.forEach((parent) => parent.normalize());
}

function findLiteralMatches(
  texts: string[],
  query: string,
  maxMatches: number
): TextSearchResponse {
  // Case folding can change a string's UTF-16 length (for example İ).
  // Escaping the query keeps it literal and returns offsets in the original text.
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return findRegexMatchesSync(texts, literal, maxMatches);
}

function findRegexMatchesSync(
  texts: string[],
  query: string,
  maxMatches: number
): TextSearchResponse {
  try {
    const regex = new RegExp(query, "gi");
    const matches: MatchRange[][] = [];
    let total = 0;
    let truncated = false;
    for (const text of texts) {
      const found: MatchRange[] = [];
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text))) {
        if (match[0].length === 0) {
          regex.lastIndex++;
          continue;
        }
        found.push({ index: match.index, length: match[0].length });
        if (++total >= maxMatches) {
          truncated = true;
          break;
        }
      }
      matches.push(found);
      if (truncated) break;
    }
    return { matches, error: null, truncated };
  } catch (error) {
    return {
      matches: [],
      error: error instanceof SyntaxError ? "invalid" : "failure",
      truncated: false,
    };
  }
}

function findRegexMatches(
  texts: string[],
  query: string,
  maxMatches: number,
  signal?: AbortSignal
): Promise<TextSearchResponse> {
  if (signal?.aborted) return Promise.resolve({ matches: [], error: null, truncated: false });
  // jsdom等Workerを持たないテスト環境では、安全な小さいfixtureだけ同期評価する。
  if (typeof Worker === "undefined") {
    return Promise.resolve(findRegexMatchesSync(texts, query, maxMatches));
  }

  return new Promise((resolve) => {
    let worker: Worker | undefined;
    const abort = () => finish({ matches: [], error: null, truncated: false });
    const fail = () => finish({ matches: [], error: "failure", truncated: false });
    function finish(result: TextSearchResponse) {
      window.clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      worker?.terminate();
      resolve(result);
    }
    const timeout = window.setTimeout(
      () => finish({ matches: [], error: "timeout", truncated: false }),
      REGEX_TIMEOUT_MS
    );
    signal?.addEventListener("abort", abort, { once: true });
    try {
      worker = new Worker(new URL("./search-regex.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<TextSearchResponse>) => finish(event.data);
      worker.onerror = fail;
      worker.addEventListener("messageerror", fail);
      worker.postMessage({ texts, query, maxMatches });
    } catch {
      fail();
    }
  });
}

export function findTextMatches(
  texts: string[],
  query: string,
  useRegex: boolean,
  maxMatches = MAX_SEARCH_MATCHES,
  signal?: AbortSignal
): Promise<TextSearchResponse> {
  if (!query || maxMatches <= 0)
    return Promise.resolve({ matches: [], error: null, truncated: false });
  return useRegex
    ? findRegexMatches(texts, query, maxMatches, signal)
    : Promise.resolve(findLiteralMatches(texts, query, maxMatches));
}

// A logical match may touch several text nodes. Keep one mark for counting,
// navigation and scroll anchoring. Continuations stay inside the original
// elements so links, styles, and event listeners survive a search.
const continuations = new WeakMap<HTMLElement, HTMLElement[]>();

export function matchParts(mark: HTMLElement) {
  return [mark, ...(continuations.get(mark) ?? [])];
}

export function setCurrentMatch(mark: HTMLElement, current: boolean) {
  mark.classList.toggle("search-match-current", current);
  for (const part of continuations.get(mark) ?? []) {
    part.classList.toggle("search-match-current", current);
  }
}

// 余白や現在の枠が付くとリンクの矩形も変わる。検索断片、リンクとも文字だけを測る。
function lineGap(nodes: Iterable<Node>) {
  const range = document.createRange();
  let bottom = -Infinity;
  let gap = Infinity;
  for (const node of nodes) {
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.top >= bottom) gap = Math.min(gap, rect.top - bottom);
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  return gap;
}

function* linkText(link: HTMLElement) {
  const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
  let text;
  while ((text = walker.nextNode())) yield text;
}

// 後半だけに一致しても、前半の下線は次行の枠と重なる。折り返すリンクでは未一致の行も含める。
function linkLineGap(link: HTMLElement) {
  if (getComputedStyle(link).display !== "inline") return 0;
  return link.getClientRects().length < 2 ? Infinity : lineGap(linkText(link));
}

/** 検索で生成した断片だけに印を付ける。インライン要素の寸法は親ブロックで監視する。 */
export function watchSearchLinks(root: HTMLElement, marks: HTMLElement[], signal: AbortSignal) {
  const blocks = new Map<Element, { parts: HTMLElement[]; links: Map<HTMLElement, HTMLElement> }>();
  for (const mark of marks) {
    for (const part of matchParts(mark)) {
      const block = part.closest("p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, div") ?? root;
      let group = blocks.get(block);
      if (!group) {
        group = { parts: [], links: new Map() };
        blocks.set(block, group);
      }
      group.parts.push(part);
      const link = part.closest<HTMLElement>("a[href]");
      if (link && root.contains(link)) group.links.set(link, part);
    }
  }
  for (const [block, group] of blocks) {
    if (!group.links.size) blocks.delete(block);
  }
  if (!blocks.size || typeof ResizeObserver === "undefined") return;

  const measure = () => {
    // 原文の 1 リンクに複数の段落があっても、リンク全体を走査するのは計測ごとに 1 回。
    const states = new Map<HTMLElement, { part: HTMLElement; gap: number }>();
    for (const { parts, links } of blocks.values()) {
      const matchGap = lineGap(parts);
      for (const [link, part] of links) {
        const gap = Math.min(matchGap, states.get(link)?.gap ?? linkLineGap(link));
        states.set(link, { part, gap });
      }
    }
    for (const { part, gap } of states.values()) {
      // 上下の枠と補助線に計 6px、下線に 1px。さらに 2px 空けば通常の位置に引く。
      part.classList.toggle("search-link-outer", gap >= 7);
      part.classList.toggle("search-link-tight", gap >= 7 && gap < 9);
    }
  };
  const observer = new ResizeObserver(measure);
  for (const block of blocks.keys()) observer.observe(block);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return measure;
}

interface Piece {
  last: boolean;
  start: number;
  end: number;
  index: number;
}

function wrapPieces(node: Text, pieces: Piece[], marks: HTMLElement[]) {
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  for (const piece of pieces) {
    if (piece.start > cursor) fragment.append(node.data.slice(cursor, piece.start));
    const anchor = marks[piece.index];
    const el = document.createElement(anchor ? "span" : "mark");
    generatedFragments.add(el);
    el.dataset.hiranoaScreen = "match";
    el.textContent = node.data.slice(piece.start, piece.end);
    if (anchor) {
      el.className = "search-match-part";
      const parts = continuations.get(anchor) ?? [];
      parts.push(el);
      continuations.set(anchor, parts);
    } else {
      el.className = "search-match";
      marks[piece.index] = el;
    }
    // A mark starts one match. Only its last fragment gets a closing edge.
    if (piece.last) el.classList.add("search-match-end");
    fragment.append(el);
    cursor = piece.end;
  }
  if (cursor < node.length) fragment.append(node.data.slice(cursor));
  node.replaceWith(fragment);
}

export async function applyHighlights(
  container: HTMLElement,
  query: string,
  useRegex: boolean,
  isCancelled: () => boolean = () => false,
  signal?: AbortSignal,
  lineOffset = 0
): Promise<HighlightResult> {
  const marks: HTMLElement[] = [];
  const hits: SearchResultItem[] = [];
  const empty = { marks, hits, error: null, truncated: false, fragmentLimited: false };
  if (!query || signal?.aborted || isCancelled()) return empty;
  const runs = textRuns(container, lineOffset);
  const result = await findTextMatches(
    runs.map((run) => run.text),
    query,
    useRegex,
    MAX_SEARCH_MATCHES,
    signal
  );
  if (result.error || signal?.aborted || isCancelled()) return { ...empty, error: result.error };

  let remaining = MAX_HIGHLIGHT_FRAGMENTS;
  for (let i = 0; i < result.matches.length; i++) {
    const ranges = result.matches[i];
    if (!ranges.length) continue;
    const { text, nodes, line } = runs[i];
    const firstIndex = hits.length;
    remaining -= highlightRanges(nodes, ranges, marks, remaining);
    const completed = marks.length - firstIndex;
    let lineNumber = line;
    let cursor = 0;
    for (let j = 0; j < completed; j++) {
      const { index, length } = ranges[j];
      if (line) {
        while (cursor < index) {
          if (text.charCodeAt(cursor++) === 10) lineNumber++;
        }
      }
      const hit = searchSnippet(text, lineNumber, index, length);
      const mark = marks[firstIndex + j];
      if (
        continuations.get(mark)?.some((el) => el.parentElement !== mark.parentElement) &&
        !mark.closest("pre")
      )
        hit.crossesMarkup = true;
      hits.push(hit);
    }
    if (completed < ranges.length)
      return { marks, hits, error: null, truncated: true, fragmentLimited: true };
  }
  return { marks, hits, error: null, truncated: result.truncated, fragmentLimited: false };
}

/** Plan complete hits before changing the DOM so that no partial hit is ever inserted. */
export function highlightRanges(
  nodes: Text[],
  ranges: MatchRange[],
  marks: HTMLElement[],
  budget = MAX_HIGHLIGHT_FRAGMENTS
): number {
  const plan: (Piece & { node: Text })[] = [];
  let nodeIndex = 0;
  let start = 0;
  hits: for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    const until = range.index + range.length;
    const checkpoint = plan.length;
    while (nodeIndex < nodes.length) {
      const node = nodes[nodeIndex];
      const end = start + node.length;
      if (node.length && range.index < end) {
        if (plan.length >= budget) {
          plan.length = checkpoint;
          break hits;
        }
        plan.push({
          node,
          last: until <= end,
          start: Math.max(0, range.index - start),
          end: Math.min(end, until) - start,
          index: marks.length + i,
        });
      }
      if (until <= end) break;
      start = end;
      nodeIndex++;
    }
  }
  for (let i = 0; i < plan.length;) {
    const node = plan[i].node;
    const first = i;
    while (i < plan.length && plan[i].node === node) i++;
    wrapPieces(node, plan.slice(first, i), marks);
  }
  return plan.length;
}
