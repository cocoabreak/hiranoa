<script lang="ts">
  import { tick } from "svelte";
  import { Search } from "@lucide/svelte";
  import { focusTrap } from "$lib/actions/focus-trap";
  import { highlightSegments, rankPickerItems, type PickerItem } from "$lib/picker/picker-match";

  let {
    title,
    guide,
    placeholder,
    items,
    loading = false,
    loadingMessage,
    emptyMessage,
    noResultsMessage,
    onselect,
    onclose,
    restoreFocus,
  }: {
    title: string;
    guide?: {
      summary: string;
      notice: string;
      spoken: string;
      describeCandidate: (item: PickerItem) => string;
      lang: string;
    };
    placeholder: string;
    items: PickerItem[];
    loading?: boolean;
    loadingMessage: string;
    emptyMessage: string;
    noResultsMessage: string;
    onselect: (item: PickerItem) => void | Promise<void>;
    onclose: () => void;
    restoreFocus?: () => boolean;
  } = $props();

  let query = $state("");
  let selectedIndex = $state(0);
  let filterInput: HTMLInputElement;
  let resultList: HTMLDivElement | undefined;
  const matches = $derived(guide && loading ? [] : rankPickerItems(items, query));
  const described = $derived(guide !== undefined);
  const message = $derived(
    loading
      ? loadingMessage
      : items.length === 0
        ? emptyMessage
        : matches.length === 0
          ? noResultsMessage
          : guide?.summary
  );

  // 読書案内の表示とキー操作は待たせず、発話だけをまとめる。
  const GUIDE_NOTIFY_MS = 150;
  let announcement = $state("");
  let pending: ReturnType<typeof setTimeout> | undefined;
  let interacted = false;

  function silence() {
    clearTimeout(pending);
    announcement = "";
  }

  function interrupt() {
    interacted = true;
    silence();
  }

  function announce(text: string) {
    silence();
    pending = setTimeout(() => {
      if (
        document.hasFocus() &&
        (document.activeElement === filterInput || resultList?.contains(document.activeElement))
      ) {
        announcement = text;
      }
    }, GUIDE_NOTIFY_MS);
  }

  const report = $derived(guide ? [guide.spoken, guide.notice].filter(Boolean).join(" ") : "");
  $effect(() => {
    if (!guide || loading) return;
    if (!interacted) announce(report);
    return silence;
  });

  function returnToFilter(event: FocusEvent) {
    if (
      guide &&
      !loading &&
      event.relatedTarget instanceof Node &&
      resultList?.contains(event.relatedTarget)
    ) {
      announce(query ? [message, guide.notice].filter(Boolean).join(" ") : report);
    }
  }

  function focusCandidate(event: FocusEvent, index: number) {
    if (!guide) return;
    selectedIndex = index;
    // 入力欄から同じ 1 件に Tab で移ると、選択変更の発話がないことがある。
    if (event.relatedTarget === filterInput && matches.length === 1) {
      announce(guide.describeCandidate(matches[index].item));
    }
  }

  // ZIP の再読み込みなどで候補が消える前に、Esc を受け取れる位置へ戻す。
  // 通知の取り消しは上の $effect の後始末に任せ、対象未指定時の初回通知を残す。
  export function beforeReload() {
    if (resultList?.contains(document.activeElement)) filterInput.focus();
  }

  $effect(() => {
    if (matches.length === 0) selectedIndex = 0;
    else if (selectedIndex >= matches.length) selectedIndex = matches.length - 1;
  });

  async function revealSelection(): Promise<void> {
    await tick();
    resultList
      ?.querySelector<HTMLElement>(`[data-picker-index="${selectedIndex}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }

  function handleInput(event: Event): void {
    if (guide) interrupt();
    query = (event.currentTarget as HTMLInputElement).value;
    // 最上位が無効でも、Enter で別の候補を誤実行しないよう先頭に戻す。
    selectedIndex = 0;
    void revealSelection();
  }

  function moveSelection(step: 1 | -1): void {
    let index = selectedIndex;
    for (let i = 0; i < matches.length; i++) {
      index = (index + step + matches.length) % matches.length;
      if (!matches[index].item.disabled) {
        selectedIndex = index;
        void revealSelection();
        return;
      }
    }
  }

  function select(item?: PickerItem): void {
    if (item && !item.disabled) void onselect(item);
  }

  function handleKeydown(event: KeyboardEvent): void {
    // Tab は focusout で取り消す。循環時は既に移動先の通知が予約されている。
    if (guide && event.key !== "Tab") interrupt();
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(event.key === "ArrowDown" ? 1 : -1);
      if (guide && matches.length === 1 && !event.repeat) {
        announce(query ? guide.describeCandidate(matches[0].item) : report);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      select(matches[selectedIndex]?.item);
    }
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) onclose();
  }
</script>

<div class="picker-backdrop" role="presentation" onclick={handleBackdropClick}>
  <div
    class="picker-dialog"
    class:described
    role="dialog"
    aria-modal="true"
    aria-label={title}
    tabindex="-1"
    onfocusout={guide ? interrupt : undefined}
    use:focusTrap={{ onEscape: onclose, restoreFocus }}
  >
    <header>{title}</header>
    <label class="picker-input">
      <Search size={16} aria-hidden="true" />
      <input
        bind:this={filterInput}
        type="text"
        value={query}
        {placeholder}
        role="combobox"
        aria-label={described ? placeholder : undefined}
        aria-describedby={described ? "guide-summary" : undefined}
        aria-expanded="true"
        aria-controls="picker-results"
        aria-activedescendant={matches[selectedIndex]
          ? `picker-result-${selectedIndex}`
          : undefined}
        autocomplete="off"
        spellcheck="false"
        oninput={handleInput}
        oncompositionstart={guide ? interrupt : undefined}
        onfocus={returnToFilter}
        onkeydown={handleKeydown}
      />
    </label>

    {#if guide}
      <div id="guide-summary" class="guide-summary" aria-live={query ? "polite" : "off"}>
        {message}
        {#if guide.notice && !loading}
          <span class="guide-notice">{guide.notice}</span>
        {/if}
      </div>
      <span role="status" aria-live="assertive" aria-atomic="true" lang={guide.lang} class="sr-only"
        >{announcement}</span
      >
    {/if}
    <div
      id="picker-results"
      class="picker-results"
      role="listbox"
      aria-label={described ? title : undefined}
      bind:this={resultList}
    >
      {#if !described && message}
        <p class="picker-status">{message}</p>
      {:else if !loading}
        {#each matches as match, index (match.item.id)}
          <button
            type="button"
            id={`picker-result-${index}`}
            class="picker-result"
            disabled={match.item.disabled}
            role="option"
            aria-selected={index === selectedIndex && !match.item.disabled}
            data-picker-index={index}
            onfocus={(event) => focusCandidate(event, index)}
            onkeydown={(event) => {
              if (!described || event.isComposing || !["ArrowUp", "ArrowDown"].includes(event.key))
                return;
              handleKeydown(event);
              resultList
                ?.querySelector<HTMLElement>(`[data-picker-index="${selectedIndex}"]`)
                ?.focus();
            }}
            onmouseenter={() => {
              if (!described || !resultList?.contains(document.activeElement))
                selectedIndex = index;
            }}
            onclick={() => select(match.item)}
          >
            <span class="picker-result-text">
              <span class="picker-result-label">
                {#each highlightSegments(match.item.label, match.labelMatches) as segment}
                  {#if segment.matched}<mark>{segment.text}</mark>{:else}{segment.text}{/if}
                {/each}
              </span>
              {#if match.item.detail}
                <span class="picker-result-detail">{match.item.detail}</span>
              {/if}
            </span>
            {#if match.item.shortcut}<kbd>{match.item.shortcut}</kbd>{/if}
          </button>
        {/each}
      {/if}
    </div>
  </div>
</div>

<style>
  .picker-backdrop {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: min(14vh, 7rem);
    background: hsl(166 40% 5% / 0.32);
  }
  .picker-dialog {
    width: min(42rem, calc(100vw - 2rem));
    overflow: hidden;
    border: 1px solid hsl(var(--border));
    border-radius: 14px;
    background: hsl(var(--popover));
    color: hsl(var(--popover-foreground));
    box-shadow: var(--dialog-shadow);
  }
  header {
    padding: 1rem 1.125rem 0.375rem;
    color: hsl(var(--muted-foreground));
    font-size: 0.75rem;
    font-weight: 600;
  }
  .picker-input {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0.375rem 0.875rem 0.875rem;
    border: 1px solid hsl(var(--ring));
    border-radius: 0.375rem;
    padding: 0 0.625rem;
    background: hsl(var(--background));
  }
  .picker-input:focus-within {
    box-shadow: 0 0 0 2px hsl(var(--ring) / 0.2);
  }
  input {
    min-width: 0;
    flex: 1;
    border: 0;
    outline: 0;
    padding: 0.625rem 0;
    background: transparent;
    color: inherit;
    font-size: 0.875rem;
  }
  .picker-results {
    max-height: min(24rem, 55vh);
    overflow-y: auto;
    border-top: 1px solid hsl(var(--border));
    padding: 0.625rem;
  }
  .described {
    display: flex;
    flex-direction: column;
    max-height: 84vh;
    overflow-y: auto;
  }
  .guide-summary {
    padding: 0 1rem 0.75rem;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  .guide-notice {
    display: block;
    margin-top: 0.25rem;
  }
  .described .picker-results:empty {
    display: none;
  }
  .described .picker-result-text {
    display: grid;
    gap: 0.25rem;
  }
  .described .picker-result-label,
  .described .picker-result-detail {
    white-space: normal;
    overflow-wrap: anywhere;
    text-overflow: clip;
  }
  .described .picker-result[aria-selected="true"] {
    outline: 2px solid hsl(var(--ring));
    outline-offset: -2px;
  }
  .described .picker-result[aria-selected="true"] .picker-result-detail {
    color: inherit;
  }
  .picker-result {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 0.75rem;
    border-radius: 0.3rem;
    padding: 0.625rem;
    text-align: left;
  }
  .picker-result:disabled {
    opacity: 0.55;
  }
  .picker-result:enabled:hover,
  .picker-result[aria-selected="true"] {
    background: hsl(var(--accent));
    color: hsl(var(--accent-foreground));
  }
  @media (forced-colors: active) {
    .picker-result:disabled {
      opacity: 1;
    }
    .picker-result[aria-selected="true"],
    .described .picker-result[aria-selected="true"] {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
  }
  .picker-result-text {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: baseline;
    gap: 0.75rem;
  }
  .picker-result-label {
    overflow: hidden;
    flex: 0 1 auto;
    font-size: 0.875rem;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  mark {
    background: transparent;
    color: hsl(var(--primary));
    font-weight: 700;
  }
  .picker-result-detail {
    overflow: hidden;
    min-width: 0;
    flex: 1;
    color: hsl(var(--muted-foreground));
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  kbd {
    flex: none;
    border: 1px solid hsl(var(--border));
    border-radius: 0.25rem;
    padding: 0.1rem 0.35rem;
    background: hsl(var(--muted));
    color: hsl(var(--muted-foreground));
    font-family: inherit;
    font-size: 0.6875rem;
  }
  .picker-status {
    padding: 1.75rem 1rem;
    color: hsl(var(--muted-foreground));
    font-size: 0.8125rem;
    text-align: center;
  }
</style>
