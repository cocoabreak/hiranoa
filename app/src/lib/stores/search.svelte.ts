import { flushSync } from "svelte";
import { createPaneScopedStore } from "./workspace.svelte";
import { readingPositionStore } from "./reading-position.svelte";
import { tabStore } from "./tab.svelte";
import type { SearchError } from "$lib/markdown/search-highlight";
import type { SearchResultItem } from "$lib/markdown/search-results";

export interface PersistedSearchState {
  open: boolean;
  query: string;
  useRegex: boolean;
}

const MAX_PERSISTED_QUERY_LENGTH = 10_000;

function createSearchStore(paneId: string) {
  let open = $state(false);
  let focusTick = $state(0);
  let query = $state("");
  let useRegex = $state(false);
  let scrollOnChange = $state(true);
  let matchCount = $state(0);
  let currentIndex = $state(-1); // -1 = マッチなし
  let error = $state<SearchError | null>(null);
  let sourceError = $state<SearchError | null>(null);
  let searching = $state(false);
  let resultVersion = $state(0);
  let truncated = $state(false);
  let results = $state<SearchResultItem[]>([]);
  let resultsTruncated = $state(false);
  let fragmentLimited = $state(false);
  let selectedResultIndex = $state(-1);
  let resultSelectionVersion = $state(0);
  let selectedResultLine = $state<number | null>(null);
  let targetLine = $state<number | null>(null);
  let lineRequestVersion = $state(0);
  let lineRequestValid: (() => boolean) | undefined;
  // next/prevによる「ユーザーが明示的にジャンプを求めた」ことを表すカウンタ。
  // setResult()によるcurrentIndexのリセット（再走査時）と区別するために使う。
  // currentIndexの値だけでは、たまたま同じ値になる再走査由来の変化と
  // 実際のユーザー操作を区別できないため。
  let navVersion = $state(0);

  return {
    get scrollOnChange() {
      return scrollOnChange;
    },
    get open() {
      return open;
    },
    get query() {
      return query;
    },
    get useRegex() {
      return useRegex;
    },
    get matchCount() {
      return matchCount;
    },
    get currentIndex() {
      return currentIndex;
    },
    get error() {
      return error;
    },
    get sourceError() {
      return sourceError;
    },
    get searching() {
      return searching;
    },
    get resultVersion() {
      return resultVersion;
    },
    beginSearch() {
      searching = true;
    },
    get truncated() {
      return truncated;
    },
    get results() {
      return results;
    },
    get fragmentLimited() {
      return fragmentLimited;
    },
    get resultsTruncated() {
      return resultsTruncated;
    },
    get selectedResultIndex() {
      return selectedResultIndex;
    },
    get resultSelectionVersion() {
      return resultSelectionVersion;
    },
    get selectedResultLine() {
      return selectedResultLine;
    },
    get navVersion() {
      return navVersion;
    },
    get lineRequestVersion() {
      return lineRequestVersion;
    },
    get targetLine() {
      return targetLine;
    },
    get sessionState(): PersistedSearchState {
      return { open, query, useRegex };
    },
    get focusTick() {
      return focusTick;
    },
    openSearch(from?: "global") {
      const view = readingPositionStore.active(paneId);
      // 全文検索の最初の行指定は、開いた文書の到着位置として扱う。
      if (from === "global") tabStore.forPane(paneId).finishSearch();
      else if (!open) view?.startSearch();
      focusTick++;
      scrollOnChange = true;
      open = true;
    },
    closeSearch() {
      const wasOpen = open;
      const view = open ? readingPositionStore.active(paneId) : undefined;
      view?.stopSearchMove();
      scrollOnChange = true;
      // queryは残す（再度Ctrl+Fで開いたときに前回検索語を再利用できる）
      open = false;
      matchCount = 0;
      currentIndex = -1;
      error = null;
      sourceError = null;
      searching = false;
      truncated = false;
      results = [];
      resultsTruncated = false;
      fragmentLimited = false;
      selectedResultIndex = -1;
      selectedResultLine = null;
      targetLine = null;
      lineRequestValid = undefined;
      // 一覧を外して本文の高さが確定してから、直後の「戻る」より先に確定する。
      if (view) flushSync();
      if (wasOpen) tabStore.forPane(paneId).finishSearch(true);
    },
    setQuery(q: string, scroll = true) {
      if (scroll && open && q && q !== query && targetLine === null)
        readingPositionStore.active(paneId)?.startSearch();
      scrollOnChange = scroll;
      query = q;
    },
    // 同じ語・同じ行の再選択も、消費時のクリアとは別の移動指示として通知する。
    setTargetLine(line: number, valid?: () => boolean) {
      targetLine = line;
      lineRequestValid = valid;
      lineRequestVersion++;
    },
    takeTargetLine() {
      const line = !lineRequestValid || lineRequestValid() ? targetLine : null;
      if (targetLine !== null && line === null) scrollOnChange = false;
      targetLine = null;
      lineRequestValid = undefined;
      return line;
    },
    selectResult(index: number, line: number) {
      readingPositionStore.active(paneId)?.startSearch();
      selectedResultIndex = index;
      selectedResultLine = line;
      resultSelectionVersion++;
    },
    clearSelectedResultLine() {
      selectedResultLine = null;
    },
    setCurrentIndex(index: number) {
      currentIndex = index;
      navVersion++;
    },
    toggleRegex() {
      if (open) readingPositionStore.active(paneId)?.startSearch();
      scrollOnChange = true;
      useRegex = !useRegex;
    },
    setRegex(value: boolean) {
      scrollOnChange = true;
      useRegex = value;
    },
    restoreSessionState(value: unknown) {
      scrollOnChange = false;
      const candidate =
        value && typeof value === "object" ? (value as Record<string, unknown>) : {};
      open = candidate.open === true;
      query =
        typeof candidate.query === "string"
          ? candidate.query.slice(0, MAX_PERSISTED_QUERY_LENGTH)
          : "";
      useRegex = candidate.useRegex === true;
      matchCount = 0;
      currentIndex = -1;
      error = null;
      sourceError = null;
      searching = false;
      truncated = false;
      results = [];
      resultsTruncated = false;
      fragmentLimited = false;
      selectedResultIndex = -1;
      selectedResultLine = null;
      targetLine = null;
      lineRequestValid = undefined;
    },
    setResult(count: number, err: SearchError | null, wasTruncated = false, originalError = err) {
      sourceError = originalError;
      matchCount = count;
      error = err;
      truncated = wasTruncated;
      currentIndex = count > 0 ? 0 : -1;
    },
    setResults(items: SearchResultItem[], wasTruncated: boolean, limitedByFragments = false) {
      searching = false;
      resultVersion++;
      fragmentLimited = limitedByFragments;
      results = items;
      resultsTruncated = wasTruncated;
      selectedResultIndex = -1;
    },
    next() {
      if (matchCount === 0) return;
      readingPositionStore.active(paneId)?.startSearch();
      currentIndex = (currentIndex + 1) % matchCount;
      selectedResultIndex = -1;
      navVersion++;
    },
    prev() {
      if (matchCount === 0) return;
      readingPositionStore.active(paneId)?.startSearch();
      currentIndex = (currentIndex - 1 + matchCount) % matchCount;
      selectedResultIndex = -1;
      navVersion++;
    },
  };
}

export const searchStore = createPaneScopedStore(createSearchStore);
