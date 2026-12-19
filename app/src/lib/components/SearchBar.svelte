<script lang="ts">
  import { searchStore as sharedsearchStore } from "$lib/stores/search.svelte";
  import { i18n } from "$lib/i18n/index.svelte";

  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { onDestroy, tick, untrack } from "svelte";
  import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Regex, Search, X } from "@lucide/svelte";
  let { paneId = workspaceStore.activePaneId }: { paneId?: string } = $props();
  const searchStore = untrack(() => sharedsearchStore.forPane(paneId));

  const m = $derived(i18n.m);

  let inputEl: HTMLInputElement;
  let localQuery = $state(searchStore.query);
  let debounceTimer: ReturnType<typeof setTimeout>;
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
      if (localQuery !== query) localQuery = query;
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

  function handleInput() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => searchStore.setQuery(localQuery), 150);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      searchStore.closeSearch();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (searchStore.query !== localQuery) {
        clearTimeout(debounceTimer);
        searchStore.setQuery(localQuery);
        return;
      }
      if (e.shiftKey) searchStore.prev();
      else searchStore.next();
    }
  }
</script>

<div
  class="find-panel shrink-0 overflow-hidden border-b bg-chrome text-xs print:hidden"
  role="search"
>
  <div class="flex items-center gap-1 px-2 py-1.5">
    <div
      class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary"
    >
      <Search size={14} class="text-muted-foreground" />
      <input
        bind:this={inputEl}
        bind:value={localQuery}
        oninput={handleInput}
        onkeydown={handleKeydown}
        type="text"
        placeholder={m.search.placeholder}
        aria-label={m.search.placeholder}
        class="h-7 min-w-0 flex-1 text-[13px] outline-none focus-visible:outline-none"
      />
    </div>

    <button
      onclick={() => searchStore.toggleRegex()}
      class="icon-button"
      class:bg-accent={searchStore.useRegex}
      title={m.search.regex}
      aria-label={m.search.regexToggle}
      aria-pressed={searchStore.useRegex}
    >
      <Regex size={15} />
    </button>

    <span class="min-w-[44px] text-center text-[11px] text-muted-foreground" aria-live="polite">
      {#if searchStore.error}
        {m.search.invalid}
      {:else if searchStore.matchCount === 0}
        0/0
      {:else}
        {searchStore.currentIndex + 1}/{searchStore.matchCount}{searchStore.truncated ? "+" : ""}
      {/if}
    </span>

    <button
      onclick={() => searchStore.prev()}
      disabled={searchStore.matchCount === 0}
      class="icon-button"
      title={m.search.prev}
      aria-label={m.search.prev}><ArrowUp size={15} /></button
    >
    <button
      onclick={() => searchStore.next()}
      disabled={searchStore.matchCount === 0}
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
      onclick={() => searchStore.closeSearch()}
      class="icon-button"
      title={m.common.close}
      aria-label={m.search.closeBar}><X size={15} /></button
    >
  </div>

  {#if resultsExpanded && localQuery && localQuery === searchStore.query}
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
              onclick={() => searchStore.selectResult(index, result.line)}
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
        {#if searchStore.resultsTruncated && !searchStore.fragmentLimited}
          <p class="border-t px-3 py-1.5 text-xs text-muted-foreground" role="status">
            {m.search.resultsLimited}
          </p>
        {/if}
      {:else if !searchStore.error && !searchStore.fragmentLimited}
        <p class="px-3 py-3 text-xs text-muted-foreground">0/0</p>
      {/if}
    </div>
  {/if}
  {#if searchStore.fragmentLimited}
    <p class="border-t px-3 py-1.5 text-xs text-muted-foreground" role="status">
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
    .find-panel > div:first-child {
      gap: 1px;
      padding-inline: 3px;
    }
  }
</style>
