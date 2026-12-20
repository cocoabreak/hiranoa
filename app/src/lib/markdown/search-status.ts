import type { readingMessages } from "$lib/i18n/reading";
import type { SearchError } from "./search-highlight";
import type { SearchResultItem } from "./search-results";

interface SearchStatus {
  error: SearchError | null;
  sourceError: SearchError | null;
  matchCount: number;
  currentIndex: number;
  truncated: boolean;
  fragmentLimited: boolean;
  results: SearchResultItem[];
  resultsTruncated: boolean;
  selectedResultIndex: number;
}
type Labels = typeof readingMessages.ja.search;

// 件数と操作の基準は本文の一致。原文のみの結果には markIndex がない。
export function describeSearch(state: SearchStatus, m: Labels, initial: boolean) {
  const {
    error,
    sourceError,
    matchCount: count,
    truncated,
    fragmentLimited,
    results,
    resultsTruncated,
  } = state;
  const current = state.currentIndex + 1;
  const selected = results[state.selectedResultIndex];
  const line = selected && selected.markIndex === undefined ? m.sourceLine(selected.line) : "";
  const warning =
    error === sourceError
      ? error
        ? m.reason[error]
        : ""
      : m.sentences([
          error ? m.partialError(true, error) : "",
          sourceError ? m.partialError(false, sourceError) : "",
        ]);
  const listLimited = resultsTruncated && !fragmentLimited;
  const text: string[] = [];
  if (line) text.push(line);
  if (fragmentLimited) {
    if (count) text.push(m.highlighted(count, current));
    if (initial || !count) text.push(m.highlightLimited);
  } else if (count) {
    const position = m.position(count, current, truncated);
    text.push(line || sourceError ? m.inBody(position) : position);
  } else if (!sourceError && results.length) {
    if (!error) text.push(m.noBody);
    if (initial || !line) text.push(m.inSource(results.length, resultsTruncated));
  } else if (!warning) text.push(m.none);
  else if (!error) text.push(m.noBody);
  else if (!sourceError) text.push(m.noSource);
  if (initial && listLimited && !truncated && count) text.push(m.resultsLimited);
  if (warning && (initial || !text.length)) text.push(warning);
  return {
    message: m.sentences(text),
    errorLabel: error ? m[error] : "",
    warning,
    listLimited,
  };
}
