<script lang="ts">
  import { flushSync } from "svelte";
  import { panels } from "$lib/actions/panels.svelte";
  import { ListTree, MessageSquareText, X } from "@lucide/svelte";
  import { allowsFocus, focusTrap, leavePanelDrawer } from "$lib/actions/focus-trap";
  import { saveSettings } from "$lib/settings-store";
  import {
    DEFAULT_TOC_WIDTH,
    MAX_PANEL_WIDTH,
    MIN_PANEL_WIDTH,
    settingsStore,
  } from "$lib/stores/settings.svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  import ResizeHandle from "./ResizeHandle.svelte";
  import TOCView from "./TOCView.svelte";
  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { annotationViews } from "$lib/stores/annotation-views";

  let { compact }: { compact: boolean } = $props();

  const m = $derived(i18n.m);
  let width = $state(settingsStore.settings.tocWidth);
  const drawerOpen = $derived(panels.tocDrawerOpen);
  const view = $derived(annotationViews.get(workspaceStore.activePaneId));
  const showNotes = $derived(panels.tocTab === "notes" && !!view);
  const notesLabel = $derived(m.annotations.title + (view?.count ? " (" + view.count + ")" : ""));
  const notesHint = $derived(view?.hasMatch ? m.annotations.same : undefined);

  $effect(() => {
    width = settingsStore.settings.tocWidth;
  });

  $effect(() => {
    if (!compact || !settingsStore.settings.tocVisible) panels.closeTocDrawer();
  });
  let followingHeading = false;
  function trapDrawer(node: HTMLElement) {
    followingHeading = false;
    return focusTrap(node, {
      onEscape: closeDrawer,
      panelDrawer: true,
      restoreFocus: () => !followingHeading,
    });
  }
  function closeDrawer() {
    panels.closeTocDrawer();
  }

  function followAnnotation() {
    if (!compact) return;
    // メモ編集中は起点へ戻す。本文での Esc は下書きの破棄になる。
    if (view?.editing) return closeDrawer();
    if (!leavePanelDrawer()) return;
    // 元の段落に戻すと、まだ見えている場合に F6 がそこを現在地として保ってしまう。
    const root = workspaceStore.root();
    flushSync();
    if (root && root === workspaceStore.root() && allowsFocus(root))
      root.focus({ preventScroll: true });
  }

  function hideToc() {
    settingsStore.toggleToc();
    void saveSettings();
  }
</script>

{#snippet body()}
  <div class="panel-header gap-1 px-1.5">
    <div
      class="flex min-w-0 flex-1 flex-wrap gap-0.5"
      role="group"
      aria-label={m.sidebar.toc + " / " + m.annotations.title}
    >
      <button class="panel-tab" aria-pressed={!showNotes} onclick={() => panels.selectToc("toc")}
        ><ListTree size={15} />{m.sidebar.toc}</button
      >
      {#if view}<button
          class="panel-tab"
          data-notes-tab
          title={notesHint}
          aria-pressed={showNotes}
          onclick={() => panels.selectToc("notes")}
          ><MessageSquareText size={14} />{notesLabel}{#if notesHint}<span aria-label={notesHint}>
              •</span
            >{/if}</button
        >{/if}
    </div>
    <button
      data-close-panel
      type="button"
      class="icon-button"
      aria-label={m.common.close}
      onclick={compact ? closeDrawer : hideToc}><X size={14} /></button
    >
  </div>
  {#if showNotes && view}{@render view.list(followAnnotation)}{:else}<TOCView
      drawer={compact}
      onselect={() => {
        followingHeading = compact;
        closeDrawer();
      }}
    />{/if}
{/snippet}
{#if settingsStore.settings.tocVisible}
  {#if compact}
    {#if drawerOpen}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        role="presentation"
        class="absolute inset-0 z-40 bg-black/30 print:hidden"
        onclick={(event) => {
          if (event.target === event.currentTarget) closeDrawer();
        }}
      >
        <div
          id="toc-drawer"
          role="dialog"
          aria-modal="true"
          aria-label={showNotes ? m.annotations.title : m.sidebar.toc}
          tabindex="-1"
          use:trapDrawer
          class="absolute inset-y-0 right-0 flex max-w-[85%] flex-col border-l bg-background shadow-xl"
          style="width: 360px"
        >
          {@render body()}
        </div>
      </div>
    {/if}
  {:else}
    <div class="contents print:hidden">
      <ResizeHandle
        label={m.accessibility.resizeToc}
        edge="left"
        size={width}
        min={MIN_PANEL_WIDTH}
        max={MAX_PANEL_WIDTH}
        defaultSize={DEFAULT_TOC_WIDTH}
        onchange={(next) => (width = next)}
        oncommit={(next) => {
          settingsStore.setTocWidth(next);
          void saveSettings();
        }}
      />
      <aside class="flex shrink-0 flex-col border-l bg-chrome" style="width: {width}px">
        {@render body()}
      </aside>
    </div>
  {/if}
{/if}

<style>
  .panel-tab {
    display: inline-flex;
    min-height: 38px;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 0 6px;
    border-block: 2px solid transparent;
    font-size: 12px;
    color: hsl(var(--muted-foreground));
  }
  .panel-tab[aria-pressed="true"] {
    border-bottom-color: hsl(var(--primary));
    color: hsl(var(--primary));
    font-weight: 600;
  }
  .panel-tab:hover {
    background: hsl(var(--muted));
  }
</style>
