<script lang="ts">
  import { searchStore as sharedsearchStore } from "$lib/stores/search.svelte";
  import { readingMessages } from "$lib/i18n/reading";
  import { i18n } from "$lib/i18n/index.svelte";

  import { describeSearch } from "$lib/markdown/search-status";
  import { comboFromEvent, keymap } from "$lib/commands/keymap";
  import { lightboxStore } from "$lib/stores/lightbox.svelte";
  import { linkPreviewStore } from "$lib/stores/link-preview.svelte";
  import { hasFocusTrap } from "$lib/actions/focus-trap";
  import { acceptsDocumentFocus, closeSearchAndFocus } from "$lib/actions/document-focus";
  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { onDestroy, tick, untrack } from "svelte";
  import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Regex, Search, X } from "@lucide/svelte";
  let {
    paneId = workspaceStore.activePaneId,
    view,
    loading = false,
    onEdit,
  }: { paneId?: string; view?: { id?: string }; loading?: boolean; onEdit?: () => void } = $props();
  const searchStore = untrack(() => sharedsearchStore.forPane(paneId));

  const m = $derived(readingMessages[i18n.locale]);
  // loading の変化と、親が発行した文書・表示モードの版の変化を分ける。
  const currentView = $derived(view);
  const tabId = $derived(currentView?.id);

  let inputEl: HTMLInputElement;
  let localQuery = $state(searchStore.query);
  let debounceTimer: ReturnType<typeof setTimeout>;
  let notifyInput = false;
  let resultsExpanded = $state(true);
  let resultsEl = $state<HTMLElement>();
  onDestroy(() => clearTimeout(debounceTimer));
  const selectedRow = $derived(
    searchStore.selectedResultIndex >= 0
      ? searchStore.selectedResultIndex
      : searchStore.results.findIndex((row) => row.markIndex === searchStore.currentIndex)
  );

  // Only external changes and refocusing the bar should replace pending input.
  $effect(() => {
    void searchStore.focusTick;
    const query = searchStore.query;
    untrack(() => {
      clearTimeout(debounceTimer);
      if (localQuery !== query) {
        localQuery = query;
        silence();
      }
    });
  });

  $effect(() => {
    void searchStore.focusTick;
    if (workspaceStore.activePaneId !== paneId) return;
    inputEl?.focus();
    inputEl?.select();
  });

  $effect(() => {
    const index = selectedRow;
    const list = resultsEl;
    if (!list || index < 0) return;
    void tick().then(() => {
      const item = list.children[index];
      if (item instanceof HTMLElement && item.isConnected)
        item.scrollIntoView({ block: "nearest" });
    });
  });

  const INPUT_DELAY_MS = 150;
  const NOTIFY_DELAY_MS = 110;
  let composing = $state(false);
  let request = $state.raw<{ initial: boolean; version: number }>();
  let live = $state.raw<{ text: string; version: number }>();
  const pending = $derived(
    loading || composing || localQuery !== searchStore.query || searchStore.searching
  );
  const active = $derived(
    searchStore.open && workspaceStore.activePaneId === paneId && !lightboxStore.open
  );
  const report = $derived(describeSearch(searchStore, m.search, true));
  const spoken = $derived(
    active && !pending && live?.version === searchStore.resultVersion ? live.text : ""
  );

  function silence() {
    notifyInput = false;
    request = undefined;
    live = undefined;
  }

  function announce(kind: "query" | "move") {
    const version = searchStore.resultVersion + (kind === "query" ? 1 : 0);
    // 初回の通知前に移動したら、未通知の失敗理由・上限を最後の位置に添える。
    const initial = kind === "query" || (request?.version === version && request.initial);
    silence();
    if (!active || !searchStore.query || hasFocusTrap()) return;
    // 検索は本文と一覧がそろうのを待つ。前後・行の選択は現在の結果を使う。
    request = { initial, version };
  }

  $effect(() => {
    // 同じタブでの表示切り替えと再描画では、反映待ちの入力を残す。
    void currentView;
    void i18n.locale;
    void active;
    void searchStore.focusTick;
    untrack(silence);
  });

  // 描画の開始時に以前の結果を破棄する。待機中に確定した新しい検索は完了まで残す。
  $effect(() => {
    if (loading) untrack(silence);
  });

  $effect(() => {
    void tabId;
    void searchStore.open;
    untrack(() => {
      clearTimeout(debounceTimer);
      if (!composing) localQuery = searchStore.query;
    });
  });

  $effect(() => {
    const job = request;
    if (!job || pending || !active || !searchStore.query) return;
    if (searchStore.resultVersion !== job.version || searchStore.selectedResultLine !== null)
      return;
    // 原文の行を選んだときは、最寄りの一致への移動も同じ操作にまとめる。
    const text = job.initial
      ? report.message
      : describeSearch(searchStore, m.search, false).message;
    const timer = setTimeout(() => {
      if (
        !hasFocusTrap() &&
        request === job &&
        active &&
        !pending &&
        searchStore.resultVersion === job.version
      )
        live = { text, version: job.version };
      request = undefined;
    }, NOTIFY_DELAY_MS);
    return () => clearTimeout(timer);
  });

  function commit() {
    clearTimeout(debounceTimer);
    if (searchStore.query === localQuery) return;
    const move = notifyInput && active && !hasFocusTrap();
    searchStore.setQuery(localQuery, move);
    if (move) announce("query");
  }

  function handleInput() {
    // 開いた直後に前回と同じ語で上書きした場合は、既存の移動指示を生かす。
    if (composing || inputEl.value !== searchStore.query) onEdit?.();
    clearTimeout(debounceTimer);
    silence();
    if (!composing) {
      // フォーカスが検索欄の外へ移っても入力は反映し、古い通知だけを取り消す。
      notifyInput = true;
      debounceTimer = setTimeout(commit, INPUT_DELAY_MS);
    }
  }

  function changeRegex() {
    if (composing) return;
    clearTimeout(debounceTimer);
    searchStore.setQuery(localQuery);
    searchStore.toggleRegex();
    announce("query");
  }

  function move(back: boolean) {
    if (pending || !searchStore.matchCount) return;
    if (back) searchStore.prev();
    else searchStore.next();
    announce("move");
  }

  function chooseRow(index: number, line: number) {
    searchStore.selectResult(index, line);
    announce("move");
  }

  function handleKeydown(e: KeyboardEvent) {
    const converting = e.isComposing || composing || e.keyCode === 229;
    const command = keymap[comboFromEvent(e) ?? ""];
    if (command === "search.open") {
      // 入力欄ではグローバル処理を通さず、WebView2 の検索を抑えて入力中の語を選択する。
      e.preventDefault();
      e.stopPropagation();
      if (!converting) inputEl.select();
      return;
    }
    if (converting) {
      if (command === "view.focusDocument" || e.key === "Escape") e.stopPropagation();
      return;
    }
    if (command === "view.focusDocument" && acceptsDocumentFocus(e)) {
      // 直後に Ctrl+F で戻っても未確定の検索語を失わず、現在地から動かさない。
      silence();
      commit();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (searchStore.query !== localQuery) commit();
      else move(e.shiftKey);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (検索欄と各ボタンから伝わる Escape だけをまとめて処理する) -->
<div
  class="find-panel shrink-0 overflow-hidden border-b bg-chrome text-xs print:hidden"
  role="search"
  onkeydown={(event) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229
    )
      return;
    event.stopPropagation();
    event.preventDefault();
    if (linkPreviewStore.visible) linkPreviewStore.close();
    else closeSearchAndFocus(paneId);
  }}
  onfocusout={(event) => {
    if (
      !(event.relatedTarget instanceof Node) ||
      !event.currentTarget.contains(event.relatedTarget)
    )
      silence();
  }}
>
  {#if active}
    <span role="status" lang={i18n.locale} aria-atomic="true" class="sr-only">{spoken}</span>
  {/if}
  {#if !spoken && !pending && searchStore.query}
    <span lang={i18n.locale} class="sr-only">{report.message}</span>
  {/if}
  <div class="find-controls flex items-center gap-1 px-2 py-1.5">
    <div
      class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary"
    >
      <Search size={14} class="text-muted-foreground" />
      <input
        data-document-search
        bind:this={inputEl}
        bind:value={localQuery}
        oncompositionstart={() => {
          composing = true;
          handleInput();
        }}
        oncompositionend={() => {
          composing = false;
          handleInput();
        }}
        oninput={handleInput}
        onkeydown={handleKeydown}
        type="text"
        placeholder={m.search.placeholder}
        aria-label={m.search.placeholder}
        class="h-7 min-w-0 flex-1 text-[13px] outline-none focus-visible:outline-none"
      />
    </div>

    <button
      onclick={changeRegex}
      class="icon-button"
      class:bg-accent={searchStore.useRegex}
      title={m.search.regex}
      aria-label={m.search.regexToggle}
      aria-pressed={searchStore.useRegex}
    >
      <Regex size={15} />
    </button>

    <span class="min-w-[44px] text-center text-[11px] text-muted-foreground" aria-hidden="true">
      {#if pending}
        …
      {:else if report.errorLabel}
        {report.errorLabel}
      {:else if searchStore.fragmentLimited && !searchStore.matchCount}
        —
      {:else if searchStore.matchCount === 0}
        0/0
      {:else}
        {searchStore.currentIndex + 1}/{searchStore.matchCount}{searchStore.truncated &&
        !searchStore.fragmentLimited
          ? "+"
          : ""}
      {/if}
    </span>

    <button
      onclick={() => move(true)}
      disabled={pending || searchStore.matchCount === 0}
      class="icon-button"
      title={m.search.prev}
      aria-label={m.search.prev}><ArrowUp size={15} /></button
    >
    <button
      onclick={() => move(false)}
      disabled={pending || searchStore.matchCount === 0}
      class="icon-button"
      title={m.search.next}
      aria-label={m.search.next}><ArrowDown size={15} /></button
    >
    <button
      onclick={() => (resultsExpanded = !resultsExpanded)}
      class="icon-button"
      title={m.search.toggleResults}
      aria-label={m.search.toggleResults}
      aria-expanded={resultsExpanded}
      >{#if resultsExpanded}<ChevronUp size={15} />{:else}<ChevronDown size={15} />{/if}</button
    >
    <button
      onclick={() => closeSearchAndFocus(paneId)}
      class="icon-button"
      title={i18n.m.common.close}
      aria-label={m.search.closeBar}><X size={15} /></button
    >
  </div>

  {#if !pending && report.warning}
    <p
      class="border-t px-3 py-1.5 text-xs"
      aria-hidden={!spoken || spoken.includes(report.warning)}
    >
      {report.warning}
    </p>
  {/if}
  {#if resultsExpanded && localQuery && !pending}
    <div class="border-t" role="region" aria-label={m.search.results}>
      {#if searchStore.results.length > 0}
        <div bind:this={resultsEl} class="max-h-[min(24vh,10rem)] overflow-y-auto px-1.5 py-1">
          {#each searchStore.results as result, index (`${result.line}-${index}`)}
            <button
              type="button"
              class="result-row flex w-full items-center gap-3 rounded-md border-l-2 border-transparent px-2 py-1.5 text-left hover:bg-muted"
              class:border-primary={selectedRow === index}
              class:bg-accent={selectedRow === index}
              aria-current={selectedRow === index ? "true" : undefined}
              onclick={() => chooseRow(index, result.line)}
            >
              <span class="current-indicator" aria-hidden="true"
                >{selectedRow === index ? "▶" : ""}</span
              >
              <span class="min-w-10 shrink-0 text-right text-[11px] text-muted-foreground"
                >{m.search.line(result.line)}</span
              >
              <span class="flex min-w-0 flex-1 whitespace-pre text-xs">
                <span class="before-text truncate" dir="rtl"><bdi>{result.before}</bdi></span><mark
                  class="max-w-full shrink-0 truncate rounded-sm bg-amber-200 text-amber-950"
                  >{result.match}</mark
                ><span class="truncate">{result.after}</span>
              </span>
            </button>
          {/each}
        </div>
        {#if report.listLimited}
          <p
            class="border-t px-3 py-1.5 text-xs text-muted-foreground"
            aria-hidden={!spoken || spoken.includes(m.search.resultsLimited)}
          >
            {m.search.resultsLimited}
          </p>
        {/if}
      {:else if !report.warning && !searchStore.fragmentLimited}
        <p class="px-3 py-3 text-xs text-muted-foreground" aria-hidden="true">0/0</p>
      {/if}
    </div>
  {/if}
  {#if !pending && searchStore.fragmentLimited}
    <p
      class="border-t px-3 py-1.5 text-xs text-muted-foreground"
      aria-hidden={!spoken || spoken.includes(m.search.highlightLimited)}
    >
      {m.search.highlightLimited}
    </p>
  {/if}
</div>

<style>
  .before-text {
    max-width: 45%;
    flex-shrink: 1;
  }
  .before-text + mark {
    max-width: 55%;
  }
  .current-indicator {
    display: none;
  }
  @media screen and (forced-colors: active) {
    .current-indicator {
      display: block;
      flex: 0 0 1em;
      margin-inline-end: -0.5rem;
    }
    .result-row,
    .result-row > span {
      color: ButtonText;
    }
    .result-row,
    .result-row mark {
      background-color: ButtonFace;
    }
    /* A native mark can otherwise be painted black on black in Night sky. */
    .result-row mark {
      forced-color-adjust: none;
      border-radius: 0;
      color: ButtonText;
      text-decoration: underline;
    }
  }
  @container (width < 385px) {
    .find-panel .icon-button {
      width: 22px;
    }
    .find-panel :global(.lucide-search) {
      display: none;
    }
    .find-panel > .find-controls {
      gap: 1px;
      padding-inline: 3px;
    }
  }
</style>
