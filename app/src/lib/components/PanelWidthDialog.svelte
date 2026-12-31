<script lang="ts">
  import { Minus, Plus, RotateCcw, X } from "@lucide/svelte";
  import { focusTrap } from "$lib/actions/focus-trap";
  import { panels } from "$lib/actions/panels.svelte";
  import { RESIZE_STEP } from "$lib/actions/resize-keyboard";
  import { i18n } from "$lib/i18n/index.svelte";
  import type { PanelLimit } from "$lib/panel-width";
  import {
    DEFAULT_SIDEBAR_WIDTH,
    DEFAULT_TOC_WIDTH,
    MIN_PANEL_WIDTH,
    settingsStore,
  } from "$lib/stores/settings.svelte";
  import { tabStore } from "$lib/stores/tab.svelte";

  type Panel = "sidebar" | "toc";
  let { limits, onclose }: { limits: Record<Panel, PanelLimit>; onclose: () => void } = $props();
  const m = $derived(i18n.m.panelWidths);

  function adjust(panel: Panel, current: number, next: number) {
    if (next !== current) panels.setWidth(panel, next);
  }
</script>

{#snippet controls(panel: Panel, value: number, defaultWidth: number, visible: boolean)}
  {@const name = m[panel]}
  {@const max = limits[panel].max}
  {@const saved = !visible || limits[panel].compact}
  {@const reset = max === null ? defaultWidth : Math.min(defaultWidth, max)}
  {@const smaller = max === null ? value : Math.max(MIN_PANEL_WIDTH, value - RESIZE_STEP)}
  {@const larger = max === null || value >= max ? value : Math.min(max, value + RESIZE_STEP)}
  {@const state =
    max === null ? "" : value === max ? m.maximum : value === MIN_PANEL_WIDTH ? m.minimum : ""}
  <fieldset class="min-w-0 border-t px-4 py-4">
    <legend class="sr-only">{name}</legend>
    <div class="flex flex-wrap items-baseline justify-between gap-x-2">
      <span class="font-semibold">{name}</span>
      <span aria-live="polite" aria-atomic="true" class="tabular-nums">
        <span class="sr-only">{name}</span>
        {#if state}<span class="mr-1 text-xs font-medium text-primary">{state}</span>{/if}
        {value} px
      </span>
    </div>
    <div id={"width-" + panel} class="mt-1 text-xs text-muted-foreground">
      {#if max === null}
        {m.temporary}
      {:else}
        {saved ? m.saved + " · " : ""}{m.range(MIN_PANEL_WIDTH, max)}
      {/if}
    </div>
    <div class="actions mt-3 flex flex-wrap gap-2">
      {#each [{ label: m.smaller, icon: Minus, next: smaller }, { label: m.larger, icon: Plus, next: larger }, { label: reset === defaultWidth ? m.reset : m.fit, icon: RotateCcw, next: reset }] as item}
        <button
          type="button"
          aria-disabled={value === item.next}
          aria-label={name + " " + item.label}
          aria-describedby={"width-" + panel}
          onclick={() => adjust(panel, value, item.next)}
          ><item.icon size={15} aria-hidden="true" />{item.label}</button
        >
      {/each}
    </div>
  </fieldset>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  role="presentation"
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 print:hidden"
  onclick={(event) => {
    if (event.target === event.currentTarget) onclose();
  }}
>
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="width-title"
    tabindex="-1"
    use:focusTrap={{ onEscape: onclose }}
    class="max-h-full w-full max-w-sm overflow-y-auto rounded-lg border bg-background text-sm text-foreground shadow-xl"
  >
    <div class="flex items-center justify-between gap-2 py-2 pl-4 pr-2">
      <h2 id="width-title" class="font-semibold">{m.title}</h2>
      <button type="button" class="icon-button" aria-label={i18n.m.common.close} onclick={onclose}>
        <X size={17} aria-hidden="true" />
      </button>
    </div>
    {@render controls(
      "sidebar",
      settingsStore.settings.sidebarWidth,
      DEFAULT_SIDEBAR_WIDTH,
      panels.visible
    )}
    {@render controls(
      "toc",
      settingsStore.settings.tocWidth,
      DEFAULT_TOC_WIDTH,
      !!tabStore.activeTabId && panels.tocVisible
    )}
  </div>
</div>

<style>
  .actions button {
    display: inline-flex;
    flex: 1 0 auto;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 0 9px;
    border: 1px solid hsl(var(--border));
    border-radius: 6px;
    font-size: 13px;
  }
  .actions button[aria-disabled="true"] {
    color: hsl(var(--muted-foreground));
    background: hsl(var(--muted));
    cursor: not-allowed;
  }
  .actions button:not([aria-disabled="true"]):hover {
    color: hsl(var(--primary));
    background: hsl(var(--accent));
  }
</style>
