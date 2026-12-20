import {
  applyHighlights,
  findTextMatches,
  highlightRanges,
  MAX_SEARCH_MATCHES,
  type MatchRange,
  type SearchError,
} from "./search-highlight";

import { extractFrontmatter } from "./frontmatter";
import { searchSnippet, type SearchResultItem } from "./search-text";
export type { SearchResultItem } from "./search-text";

export interface SearchResultList {
  items: SearchResultItem[];
  error: SearchError | null;
  truncated: boolean;
}

export async function buildSearchResults(
  raw: string,
  query: string,
  useRegex: boolean,
  signal?: AbortSignal
): Promise<SearchResultList & { ranges: MatchRange[] }> {
  const ranges: MatchRange[] = [];
  if (!query) return { items: [], ranges, error: null, truncated: false };
  const lines = raw.split("\n");
  const result = await findTextMatches(
    lines.map((line) => line.replace(/\r$/, "")),
    query,
    useRegex,
    MAX_SEARCH_MATCHES,
    signal
  );
  if (result.error) return { items: [], ranges, error: result.error, truncated: false };

  const items: SearchResultItem[] = [];
  let offset = 0;
  for (let lineIndex = 0; lineIndex < result.matches.length; lineIndex++) {
    const line = lines[lineIndex].replace(/\r$/, "");
    for (const range of result.matches[lineIndex]) {
      items.push(searchSnippet(line, lineIndex + 1, range.index, range.length));
      ranges.push({ index: offset + range.index, length: range.length });
    }
    offset += lines[lineIndex].length + 1;
  }
  return { items, ranges, error: null, truncated: result.truncated };
}

// A display match can have the same spelling as a link destination. Pair
// repeated spellings by adjacent text so the source-only snippet survives.
function sourceOnly(source: SearchResultItem[], view: SearchResultItem[]) {
  const candidates = new Map<string, SearchResultItem[]>();
  for (const hit of source) {
    const group = candidates.get(hit.match) ?? [];
    group.push(hit);
    candidates.set(hit.match, group);
  }
  const paired = new Set<SearchResultItem>();
  const plain = (s: string) =>
    s.replace(/\]\([^()\n]*\)/g, "").replace(/\\([!-/:-@[-\x60{-~])|[*_~\x60[\]]/g, "$1");
  const contexts = new Map(
    source.map((hit) => [
      hit,
      {
        before: plain(hit.before),
        after: plain(hit.after),
        destination: /\]\([^()\n]*$/.test(hit.before),
      },
    ])
  );
  for (const visible of view) {
    if (visible.crossesMarkup) continue;
    const group = candidates.get(visible.match);
    if (!group?.length) continue;
    let best = 0;
    let bestScore = -Infinity;
    // A destination must not win an ambiguous comparison with ordinary prose,
    // even if its parentheses happen to match punctuation around the visible word.
    const hasProse = group.some((candidate) => !contexts.get(candidate)!.destination);
    if (group.length > 1) {
      for (let i = 0; i < group.length; i++) {
        const { before, after, destination } = contexts.get(group[i])!;
        if (destination && hasProse) continue;
        let score = 0;
        if (before === visible.before) score += 6;
        if (after === visible.after) score += 6;
        for (let k = 1; k <= before.length && before.at(-k) === visible.before.at(-k); k++) score++;
        for (let k = 0; k < after.length && after[k] === visible.after[k]; k++) score++;
        if (score > bestScore) {
          best = i;
          bestScore = score;
        }
      }
    }
    paired.add(group.splice(best, 1)[0]);
  }
  return source.filter((hit) => !paired.has(hit));
}

// Merge by line, not by document-wide ordinal. A rendered phrase may not occur
// literally in Markdown, while destinations and metadata can be source-only.
export function mergeSearchResults(
  raw: SearchResultList,
  visible: SearchResultItem[]
): SearchResultList {
  if (!visible.length || raw.error) return raw;
  const rows = new Map<number, { source: SearchResultItem[]; view: SearchResultItem[] }>();
  const row = (line: number) => {
    let value = rows.get(line);
    if (!value) {
      value = { source: [], view: [] };
      rows.set(line, value);
    }
    return value;
  };
  for (const item of raw.items) row(item.line).source.push(item);
  visible.forEach((hit, markIndex) => {
    const line = hit.line || raw.items[markIndex]?.line || 1;
    row(line).view.push({ ...hit, line, markIndex });
  });
  const items: SearchResultItem[] = [];
  let truncated = raw.truncated;
  for (const line of [...rows.keys()].sort((a, b) => a - b)) {
    const { source, view } = rows.get(line)!;
    // Preserve Markdown context when there is an unambiguous one-to-one match.
    // A decorated match or a different regex hit needs the rendered context.
    const oneToOne =
      source.length === view.length &&
      source.every((hit, i) => !view[i].crossesMarkup && hit.match === view[i].match);
    let group: SearchResultItem[];
    if (oneToOne) {
      group = source.map((hit, i) => ({ ...hit, markIndex: view[i].markIndex }));
    } else {
      group = [...view, ...sourceOnly(source, view)];
    }
    for (const item of group) {
      items.push(item);
      if (items.length === MAX_SEARCH_MATCHES) {
        truncated = true;
        break;
      }
    }
    if (items.length === MAX_SEARCH_MATCHES) break;
  }
  return { items, truncated, error: null };
}

/** Keep source-view regex anchors, result rows, and highlights on the same lines. */
export async function searchPage(
  root: HTMLElement | null,
  raw: string,
  query: string,
  useRegex: boolean,
  sourceMode: boolean,
  signal: AbortSignal
) {
  const source = buildSearchResults(raw, query, useRegex, signal);
  // 描画できなかった本文の代わりにエラーの説明文を検索しない。原文の行は利用できる。
  if (!root) {
    const { items, truncated, error } = await source;
    return {
      marks: [],
      lines: [],
      error: "failure" as const,
      sourceError: error,
      truncated: false,
      fragmentLimited: false,
      results: { items, truncated },
    };
  }
  if (sourceMode) {
    const result = await source;
    const marks: HTMLElement[] = [];
    if (!signal.aborted && result.ranges.length && root.textContent === raw) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      while (walker.nextNode()) nodes.push(walker.currentNode as Text);
      highlightRanges(nodes, result.ranges, marks);
    }
    const items = result.items.slice(0, marks.length).map((item, i) => ({ ...item, markIndex: i }));
    const fragmentLimited = marks.length < result.ranges.length && !signal.aborted;
    return {
      marks,
      lines: items.map((item) => item.line),
      truncated: result.truncated || fragmentLimited,
      fragmentLimited,
      error: result.error,
      sourceError: result.error,
      results: { items, truncated: result.truncated },
    };
  }

  const prefixLength = raw.length - extractFrontmatter(raw).content.length;
  const lineOffset = raw.slice(0, prefixLength).split("\n").length - 1;
  const [rendered, original] = await Promise.all([
    applyHighlights(root, query, useRegex, () => signal.aborted, signal, lineOffset),
    source,
  ]);
  return {
    marks: rendered.marks,
    lines: rendered.hits.map((hit, i) => hit.line || original.items[i]?.line || 0),
    truncated: rendered.truncated,
    fragmentLimited: rendered.fragmentLimited,
    error: rendered.error,
    sourceError: original.error,
    results: mergeSearchResults(original, rendered.hits),
  };
}
