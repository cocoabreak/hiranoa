<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import {
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    ArrowUp,
    Maximize,
    Minus,
    Plus,
    X,
  } from "@lucide/svelte";
  import { lightboxStore } from "$lib/stores/lightbox.svelte";
  import { readingMessages } from "$lib/i18n/reading";
  import { i18n } from "$lib/i18n/index.svelte";
  import { focusTrap } from "$lib/actions/focus-trap";
  import {
    directions,
    initialView,
    keyAction,
    measureMedia,
    MIN_ZOOM,
    moveView,
    type Geometry,
    type View,
    type ViewAction,
  } from "./lightbox-view";

  const arrows = { left: ArrowLeft, up: ArrowUp, down: ArrowDown, right: ArrowRight };
  const ANNOUNCE_DELAY_MS = 180;
  const m = $derived(readingMessages[i18n.locale].lightbox);
  const content = $derived(lightboxStore.content);
  let view = $state.raw<View>(initialView);
  let bounds = $state.raw<Geometry | null>(null);
  let stage: HTMLElement = $state()!;
  let image: HTMLImageElement | undefined = $state();
  let svgHost: HTMLDivElement | undefined = $state();
  let barHeight = $state(48);
  let drag: { id: number; x: number; y: number } | null = null;
  let announcement = $state("");
  let pending: ReturnType<typeof setTimeout>;
  const percent = $derived(Math.round(view.zoom * 100));

  $effect(() => {
    const media = content?.type === "svg" ? content.svg : image;
    if (!stage || !media) return;
    if (media instanceof SVGSVGElement) {
      if (!svgHost) return;
      svgHost.replaceChildren(media);
    }
    const measure = () => {
      bounds = measureMedia(stage, media, view);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    observer.observe(media);
    media.addEventListener("load", measure);
    untrack(measure);
    return () => {
      observer.disconnect();
      media.removeEventListener("load", measure);
    };
  });

  function perform(action: ViewAction, large = false) {
    const next = moveView(view, action, bounds, large);
    if (next.zoom === view.zoom && next.x === view.x && next.y === view.y) return;
    if (next.zoom !== view.zoom || action === "fit") {
      clearTimeout(pending);
      announcement = "";
      pending = setTimeout(() => {
        announcement = action === "fit" ? m.fitted : m.zoom(percent);
      }, ANNOUNCE_DELAY_MS);
    }
    if (action === "fit") drag = null;
    view = next;
  }

  function handleKey(e: KeyboardEvent) {
    const action = keyAction(e);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    perform(action, e.shiftKey);
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (e.deltaY) perform(e.deltaY < 0 ? "zoomIn" : "zoomOut");
  }

  function handlePointerDown(e: PointerEvent) {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX - view.x, y: e.clientY - view.y };
  }
  function handlePointerMove(e: PointerEvent) {
    if (drag?.id === e.pointerId) view = { ...view, x: e.clientX - drag.x, y: e.clientY - drag.y };
  }
  function endDrag(e: PointerEvent) {
    if (drag?.id === e.pointerId) drag = null;
  }

  onDestroy(() => clearTimeout(pending));
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  role="dialog"
  aria-modal="true"
  aria-label={content?.type === "svg" ? m.diagramTitle : m.dialogTitle}
  lang={i18n.locale}
  tabindex="-1"
  use:focusTrap={{ onEscape: lightboxStore.close, restoreFocus: () => false }}
  class="lightbox fixed inset-0 z-[60] flex justify-center bg-black/60 text-foreground print:hidden"
  style:--bar-height={barHeight + "px"}
  onkeydown={handleKey}
>
  <!-- 操作バーから背景へポインターが外れたとき、共通の親に届く click で閉じない。 -->
  <div class="absolute inset-0" role="presentation" onclick={lightboxStore.close}></div>
  <button
    type="button"
    onclick={lightboxStore.close}
    class="close"
    aria-label={i18n.m.common.close}
    title={i18n.m.common.close + " (Esc)"}><X size={19} /></button
  >

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={stage}
    class="stage absolute w-[75vw] cursor-grab select-none overflow-hidden rounded-lg bg-background active:cursor-grabbing"
    onwheel={handleWheel}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={endDrag}
    onpointercancel={endDrag}
    onlostpointercapture={endDrag}
    ondblclick={() => perform("fit")}
  >
    <div
      class="flex h-full w-full items-center justify-center"
      style="transform: translate({view.x}px, {view.y}px) scale({view.zoom})"
    >
      {#if content?.type === "image"}
        <img
          bind:this={image}
          src={content.src}
          alt={content.alt}
          class="max-h-full max-w-full object-contain"
          draggable="false"
        />
      {:else if content?.type === "svg"}
        <div
          data-hiranoa-screen={content.screen}
          class="flex h-full w-full items-center justify-center [&_svg]:max-h-full [&_svg]:max-w-full"
          bind:this={svgHost}
        ></div>
      {/if}
    </div>
  </div>

  <div role="group" aria-label={m.controls} class="controls" bind:clientHeight={barHeight}>
    <div class="cluster">
      <button
        type="button"
        aria-label={m.zoomOut}
        title={m.zoomOut + " (−)"}
        aria-disabled={view.zoom === MIN_ZOOM}
        onclick={() => perform("zoomOut")}><Minus size={18} /></button
      >
      <span class="percent" aria-hidden="true">{percent}%</span>
      <span class="sr-only" role="status" aria-atomic="true">{announcement}</span>
      {#if !announcement}<span class="sr-only">{m.zoom(percent)}</span>{/if}
      <button
        type="button"
        aria-label={m.zoomIn}
        title={m.zoomIn + " (+)"}
        onclick={() => perform("zoomIn")}><Plus size={18} /></button
      >
      <button type="button" class="fit" title={m.fit + " (0)"} onclick={() => perform("fit")}
        ><Maximize size={16} />{m.fit}</button
      >
    </div>
    <div class="cluster">
      {#each directions as direction}
        {@const Icon = arrows[direction]}
        <button
          type="button"
          aria-label={m[direction]}
          title={m[direction]}
          aria-disabled={moveView(view, direction, bounds) === view}
          onclick={() => perform(direction)}><Icon size={18} /></button
        >
      {/each}
    </div>
  </div>
</div>

<style>
  .lightbox {
    --bottom-space: calc(var(--bar-height) + 18px);
    --top-space: 56px;
  }
  .stage {
    top: clamp(var(--top-space), 12.5vh, calc(25vh - var(--bottom-space)));
    height: min(75vh, calc(100% - var(--top-space) - var(--bottom-space)));
    touch-action: none;
  }
  .controls,
  .close {
    position: absolute;
    background: hsl(var(--background));
    box-shadow: var(--dialog-shadow);
    border: 1px solid hsl(var(--border));
  }
  .controls {
    bottom: max(8px, calc(6.25vh - var(--bar-height) / 2 - 1px));
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    max-width: calc(100% - 16px);
    gap: 6px 10px;
    padding: 6px 8px;
    border-radius: 14px;
  }
  @media screen and (forced-colors: none) {
    :global(.dark) .controls {
      border-color: color-mix(in srgb, hsl(var(--border)) 60%, hsl(var(--muted-foreground)));
    }
  }
  .cluster {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }
  .percent {
    min-width: 3.5em;
    max-width: 7em;
    text-align: center;
    font-size: 14px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  button {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    min-width: 34px;
    height: 34px;
    border-radius: var(--radius);
  }
  .fit {
    font-size: 13px;
    gap: 6px;
    padding: 0 9px;
    white-space: nowrap;
    margin-left: 5px;
    background: hsl(var(--muted));
  }
  button.close {
    top: 10px;
    right: 12px;
    width: 36px;
    height: 36px;
    border-radius: 50%;
  }
  button[aria-disabled="true"] {
    cursor: default;
    color: hsl(var(--muted-foreground) / 0.55);
  }
  button:not([aria-disabled="true"]):hover {
    background: hsl(var(--accent));
    color: hsl(var(--heading));
  }
  button:focus-visible {
    outline: 2px solid hsl(var(--ring));
    outline-offset: -2px;
  }
  @media (forced-colors: active) {
    button {
      background: ButtonFace;
      color: ButtonText;
      border: 1px solid ButtonText;
    }
    button[aria-disabled="true"] {
      color: GrayText;
      border-color: GrayText;
    }
    button:focus-visible {
      outline-color: Highlight;
      outline-offset: 1px;
    }
  }
</style>
