<script lang="ts">
  import { Minus, Plus, RotateCcw } from "@lucide/svelte";
  import WidthDialog from "./WidthDialog.svelte";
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
    <div class="width-actions mt-3 flex flex-wrap gap-2">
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

<WidthDialog {onclose} titleId="width-title" title={m.title}>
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
</WidthDialog>
