<script lang="ts">
  import { moveOtherPaneLabel } from "$lib/pane-labels";

  import { Columns2, ArrowRightLeft, X, History } from "@lucide/svelte";
  import { onMount, tick } from "svelte";
  import { resizeDrag } from "$lib/actions/resize-drag";
  import {
    PANE_MIN_WIDTH,
    SPLIT_HANDLE_WIDTH,
    SPLIT_STEP,
    nextSplitRatio,
    splitPercentages,
    sameRatio,
    splitPosition,
  } from "$lib/split-position";
  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { readingPositionStore } from "$lib/stores/reading-position.svelte";
  import { tabStore } from "$lib/stores/tab.svelte";
  import { uiStore } from "$lib/stores/ui.svelte";
  import { splitView, unsplitView, moveTabToOther } from "$lib/actions/workspace-actions";
  import { i18n } from "$lib/i18n/index.svelte";
  import TabBar from "./TabBar.svelte";
  import MarkdownViewer from "./MarkdownViewer.svelte";

  let { ready }: { ready: boolean } = $props();
  let element: HTMLElement;
  let separator = $state<HTMLDivElement>();
  let switcher = $state<HTMLDivElement>();
  let width = $state(0);
  const split = $derived(workspaceStore.paneIds.length === 2);
  const position = $derived(split ? splitPosition(width, workspaceStore.splitRatio) : null);
  const narrow = $derived(split && width > 0 && !position);
  let dragging = $state(false);
  let preview = $state<number | null>(null);
  const ratio = $derived(preview ?? position?.ratio ?? workspaceStore.splitRatio);
  const m = $derived(i18n.m.split);
  onMount(() => {
    const observer = new ResizeObserver(([entry]) => {
      // 本文の HTML に同じ属性があっても、アプリの操作部だけでフォーカスを受け渡す。
      const focused = document.activeElement;
      const moving = focused === separator || switcher?.contains(focused);
      const previous = narrow;
      width = entry.contentRect.width;
      if (moving && previous !== narrow) {
        void tick().then(() => {
          if (document.activeElement !== document.body) return;
          const target =
            separator ?? switcher?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
          target?.focus({ preventScroll: true });
        });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
  function beforeResize() {
    // 通常表示では各ペインの幅監視が調整前の文字を保持する。
    // 境界のキー操作ごとに保存し直すと、折り返した行頭へずれていく。
    for (const id of workspaceStore.paneIds)
      if (readingPositionStore.active(id)?.mode !== "rendered") readingPositionStore.preserve(id);
  }
  function commitRatio(next: number) {
    if (!position || sameRatio(next, position.ratio)) return;
    beforeResize();
    workspaceStore.setRatio(next);
  }

  function adjust(step: number) {
    if (position && !dragging) commitRatio(nextSplitRatio(position, step));
  }

  function showPreview(next: number) {
    if (!dragging || !position || (preview === null && next === position.ratio)) return;
    if (preview === null) beforeResize();
    preview = next;
  }
</script>

<div bind:this={element} class="print-expand flex min-w-0 flex-1 flex-col">
  {#if narrow}
    <div
      bind:this={switcher}
      class="flex gap-1 border-b px-2 py-1 print:hidden"
      role="group"
      aria-label={m.focus}
    >
      {#each workspaceStore.paneIds as id, index}
        <button
          class="rounded px-3 py-1 text-xs hover:bg-muted"
          class:bg-accent={id === workspaceStore.activePaneId}
          aria-pressed={id === workspaceStore.activePaneId}
          onclick={() => workspaceStore.activate(id)}>{index === 0 ? m.left : m.right}</button
        >
      {/each}
    </div>
  {/if}
  {#if position}
    <span id="split-ratio-hint" class="sr-only"
      >{position.min === position.max ? m.fixed : m.ratioHint}</span
    >
  {/if}
  <div class="print-expand flex min-h-0 flex-1">
    {#each workspaceStore.paneIds as paneId, index (paneId)}
      {@const isActivePane = split && paneId === workspaceStore.activePaneId}
      {@const labelId = `pane-active-${paneId}`}
      {@const active = tabStore
        .forPane(paneId)
        .tabs.find((tab) => tab.id === tabStore.forPane(paneId).activeTabId)}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <section
        data-pane-id={paneId}
        aria-label={index === 0 ? m.left : m.right}
        aria-describedby={isActivePane ? labelId : undefined}
        class="print-expand viewer-pane flex min-w-0 flex-col"
        class:pane-active={isActivePane}
        style:min-width={split && !narrow ? `${PANE_MIN_WIDTH}px` : undefined}
        class:pane-hidden={narrow && paneId !== workspaceStore.activePaneId}
        style:flex={split && !narrow ? `${index === 0 ? ratio : 1 - ratio} 1 0%` : "1 1 0%"}
        onpointerdown={() => workspaceStore.activate(paneId)}
        onfocusin={() => workspaceStore.activate(paneId)}
      >
        {#if active || split}
          <div class="panel-header min-w-0 bg-chrome print:hidden">
            <div class="min-w-0 flex-1"><TabBar {paneId} {split} /></div>
            <div class="flex shrink-0 items-center gap-0.5 px-1">
              {#if split}
                <span
                  id={labelId}
                  class="pane-label shrink-0 text-xs font-semibold whitespace-nowrap text-primary"
                  >{m.active}</span
                >
              {/if}
              {#if active?.source?.kind === "native" && active.document}
                <button
                  type="button"
                  class="history-button flex h-7 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-heading"
                  aria-label={i18n.m.gitHistory.open}
                  title={i18n.m.gitHistory.open}
                  onclick={() => uiStore.openGitHistory(active.document!, active.title)}
                  ><History size={15} />{#if !split && width >= 490}<span
                      >{i18n.m.gitHistory.history}</span
                    >{/if}</button
                >
              {/if}
              {#if split}
                <button
                  title={moveOtherPaneLabel(paneId)}
                  aria-label={moveOtherPaneLabel(paneId)}
                  class="icon-button"
                  disabled={!tabStore.forPane(paneId).activeTabId}
                  onclick={() => moveTabToOther(paneId, tabStore.forPane(paneId).activeTabId!)}
                  ><ArrowRightLeft size={15} /></button
                >
                <button
                  title={m.unsplit}
                  aria-label={m.unsplit}
                  class="icon-button"
                  onclick={unsplitView}><X size={15} /></button
                >
              {:else}
                <button
                  title={`${m.split} (Ctrl+\\)`}
                  aria-label={m.split}
                  class="icon-button"
                  disabled={!tabStore.activeTabId}
                  onclick={splitView}><Columns2 size={15} /></button
                >
              {/if}
            </div>
          </div>
        {:else if ready}
          {#await import("./Welcome.svelte") then welcome}
            <welcome.default />
          {/await}
        {/if}
        <MarkdownViewer {paneId} />
      </section>
      {#if position && index === 0}
        {@const percent = splitPercentages(position, ratio)}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          role="separator"
          tabindex="0"
          aria-label={m.resize}
          aria-describedby="split-ratio-hint"
          aria-orientation="vertical"
          bind:this={separator}
          aria-valuemin={percent.min}
          aria-valuemax={percent.max}
          aria-valuenow={percent.left}
          aria-valuetext={m.value(percent.left, percent.right)}
          aria-disabled={position.min === position.max}
          style:width={`${SPLIT_HANDLE_WIDTH}px`}
          class="shrink-0 touch-none select-none bg-border focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring print:hidden {position.min ===
          position.max
            ? 'cursor-default'
            : 'cursor-col-resize hover:bg-primary/50'}"
          use:resizeDrag={{
            edge: "right",
            size: ratio,
            min: position.min,
            max: position.max,
            ratioBase: position.available,
            enabled: position.min !== position.max && !uiStore.widthDialog,
            defaultSize: 0.5,
            onchange: showPreview,
            oncommit: commitRatio,
            ondragchange: (active) => {
              dragging = active;
              preview = null;
            },
          }}
          onkeydown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              adjust(event.key === "ArrowLeft" ? -SPLIT_STEP : SPLIT_STEP);
            }
          }}
        ></div>
      {/if}
    {/each}
  </div>
</div>

{#if uiStore.widthDialog === "split"}
  {#await import("./SplitPositionDialog.svelte") then dialog}
    <dialog.default
      {split}
      {position}
      onadjust={adjust}
      onclose={() => uiStore.closeWidthDialog()}
    />
  {/await}
{/if}

<style>
  .viewer-pane {
    position: relative;
    container-type: inline-size;
  }
  .pane-hidden,
  .pane-label {
    display: none;
  }
  @media screen {
    .pane-active::before {
      content: "";
      position: absolute;
      inset: 0 0 auto;
      border-top: 3px solid hsl(var(--primary));
      z-index: 20;
      pointer-events: none;
    }
    .pane-active > .panel-header {
      background-color: hsl(var(--accent));
    }
    /* 選択タブ内だけは従来どおり背景色の上にアクセント色を重ねる。 */
    .pane-active .history-button:hover,
    .pane-active > .panel-header :global(.icon-button:enabled:hover:not(.active-tab *)) {
      background-color: hsl(var(--background));
    }
    @container (min-width: 420px) {
      /* 操作側を切り替えてもタブ列やボタンを動かさない。 */
      .pane-label {
        display: block;
        visibility: hidden;
        margin-inline: 0.375rem 0.625rem;
      }
      .pane-active .pane-label {
        visibility: visible;
      }
    }
  }
  @media screen and (forced-colors: active) {
    .pane-active::before {
      border-color: Highlight;
    }
    .pane-label {
      color: CanvasText;
    }
  }
  @media print {
    :global(body.printing-pane) .viewer-pane:not(:global(.print-target)) {
      display: none !important;
    }
    .viewer-pane:global(.print-target) {
      display: flex !important;
      flex: 1 !important;
    }
  }
</style>
