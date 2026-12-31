<script lang="ts">
  import BrandMark from "./BrandMark.svelte";
  import { onMount } from "svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { invoke } from "@tauri-apps/api/core";
  import {
    Copy,
    Menu,
    Minus,
    Square,
    X,
    ArrowLeft,
    ArrowRight,
    PanelLeft,
    PanelRight,
    Search,
    MessageSquareText,
  } from "@lucide/svelte";
  import { i18n } from "$lib/i18n/index.svelte";

  import { runCommand } from "$lib/commands/registry";
  import { panels } from "$lib/actions/panels.svelte";
  import { navigationFor } from "$lib/actions/history-actions";
  import { explorerStore } from "$lib/stores/explorer.svelte";
  import { annotationViews } from "$lib/stores/annotation-views";
  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { tocStore } from "$lib/stores/toc.svelte";
  import { tabStore } from "$lib/stores/tab.svelte";

  const appWindow = getCurrentWindow();
  const m = $derived(i18n.m);
  const showOutlineLabel = $derived(panels.compactToc && tocStore.headings.length > 0);
  const annotations = $derived(annotationViews.get(workspaceStore.activePaneId));
  const quickOpen = $derived(!!explorerStore.source);
  const searchLabel = $derived(quickOpen ? m.shell.fileSearch : m.shell.commandSearch);
  const shortcut = $derived(quickOpen ? "Ctrl P" : "Ctrl Shift P");
  const navigation = $derived(navigationFor(workspaceStore.activePaneId));
  const back = $derived(navigation.label(-1));
  const forward = $derived(navigation.label(1));
  let maximized = $state(false);

  async function refreshMaximized() {
    maximized = await appWindow.isMaximized();
  }

  async function showAppMenu(target: HTMLButtonElement) {
    const rect = target.getBoundingClientRect();
    try {
      await invoke("show_app_menu", { x: rect.left, y: rect.bottom });
    } catch (error) {
      console.warn("ネイティブメニューを表示できませんでした:", error);
    }
  }

  onMount(() => {
    void refreshMaximized();
    let destroyed = false;
    let unlisten: (() => void) | undefined;
    appWindow.onResized(refreshMaximized).then((fn) => {
      if (destroyed) fn();
      else unlisten = fn;
    });
    return () => {
      destroyed = true;
      unlisten?.();
    };
  });
</script>

<div
  role="banner"
  data-tauri-drag-region
  class="titlebar grid shrink-0 select-none border-b bg-chrome text-muted-foreground print:hidden"
  ondblclick={(event) => {
    if ((event.target as HTMLElement).closest("button")) return;
    void appWindow.toggleMaximize().then(refreshMaximized);
  }}
>
  <div data-tauri-drag-region class="flex h-full min-w-0 items-center">
    <button
      data-app-menu
      class="icon-button mx-2.5"
      title={m.titlebar.menu}
      aria-label={m.titlebar.menu}
      onclick={(event) => void showAppMenu(event.currentTarget)}><Menu size={16} /></button
    >
    <BrandMark size={22} />
    <span
      data-tauri-drag-region
      class="ml-2 truncate text-sm font-semibold text-heading max-[710px]:hidden">Hiranoa</span
    >
  </div>
  <div class="tools flex min-w-0 items-center gap-1" data-tauri-drag-region>
    <button
      class="icon-button"
      disabled={!back}
      title={m.titlebar.navigation(m.common.back, "Alt+←", back)}
      aria-describedby={back ? "nav-back-detail" : undefined}
      aria-label={m.common.back}
      onclick={() => runCommand("nav.back")}><ArrowLeft size={16} /></button
    >
    <button
      class="icon-button"
      disabled={!forward}
      title={m.titlebar.navigation(m.common.forward, "Alt+→", forward)}
      aria-describedby={forward ? "nav-forward-detail" : undefined}
      aria-label={m.common.forward}
      onclick={() => runCommand("nav.forward")}><ArrowRight size={16} /></button
    >
    {#if back}<span class="sr-only" id="nav-back-detail">{m.titlebar.destination(back)}</span>{/if}
    {#if forward}<span class="sr-only" id="nav-forward-detail"
        >{m.titlebar.destination(forward)}</span
      >{/if}
    <button
      class="flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-lg border bg-background px-3 text-xs hover:border-primary hover:text-primary max-[565px]:justify-center max-[565px]:px-1"
      aria-label={searchLabel}
      title={searchLabel + " (" + shortcut + ")"}
      onclick={() => runCommand(quickOpen ? "quickOpen.open" : "commandPalette.open")}
    >
      <Search size={14} />
      <span class="flex-1 truncate text-left max-[565px]:hidden">{searchLabel}</span>
      <kbd class="key-hint border-0 max-[830px]:hidden">{shortcut}</kbd>
    </button>
  </div>
  <div class="window-tools flex h-full items-center justify-end" data-tauri-drag-region>
    <div class="flex items-center gap-1">
      {#if annotations && (panels.compactToc || !panels.tocVisible)}
        <button
          class="icon-button"
          data-open-annotations
          aria-expanded={panels.tocDrawerOpen && panels.tocTab === "notes"}
          title={m.annotations.title}
          aria-label={m.annotations.title}
          onclick={() => panels.selectToc("notes")}><MessageSquareText size={16} /></button
        >
      {/if}
      <button
        class="icon-button"
        title={m.commands.toggleSidebar + " (Ctrl+B)"}
        aria-label={m.commands.toggleSidebar}
        aria-pressed={panels.visible}
        onclick={() => runCommand("panel.toggleSidebar")}><PanelLeft size={16} /></button
      >
      <button
        class="icon-button"
        class:with-label={showOutlineLabel}
        title={m.shell.rightPane + " (Ctrl+J)"}
        aria-label={showOutlineLabel ? m.sidebar.openToc : m.shell.rightPane}
        disabled={!tabStore.activeTabId}
        aria-pressed={!!tabStore.activeTabId && panels.tocVisible}
        onclick={() => {
          if (showOutlineLabel && (!panels.tocDrawerOpen || panels.tocTab === "notes"))
            panels.selectToc("toc");
          else runCommand("panel.toggleToc");
        }}
        ><PanelRight size={16} />{#if showOutlineLabel}<span>{m.sidebar.toc}</span>{/if}</button
      >
    </div>
    <span data-tauri-drag-region class="mx-3 h-4 border-l max-[530px]:mx-1"></span>
    <div class="window-controls flex h-full shrink-0">
      <button
        class="flex w-11 items-center justify-center hover:bg-muted hover:text-foreground"
        title={m.titlebar.minimize}
        aria-label={m.titlebar.minimize}
        onclick={() => appWindow.minimize()}><Minus size={14} /></button
      >
      <button
        class="flex w-11 items-center justify-center hover:bg-muted hover:text-foreground"
        title={maximized ? m.titlebar.restore : m.titlebar.maximize}
        aria-label={maximized ? m.titlebar.restore : m.titlebar.maximize}
        onclick={async () => {
          await appWindow.toggleMaximize();
          await refreshMaximized();
        }}
      >
        {#if maximized}<Copy size={13} />{:else}<Square size={12} />{/if}
      </button>
      <button
        class="flex w-11 items-center justify-center hover:bg-destructive hover:text-destructive-foreground"
        title={m.titlebar.close}
        aria-label={m.titlebar.close}
        onclick={() => appWindow.close()}><X size={15} /></button
      >
    </div>
  </div>
</div>

<style>
  .with-label {
    width: auto;
    padding-inline: 4px;
    gap: 4px;
    font-size: 12px;
  }
  @media (max-width: 450px) {
    .with-label span {
      display: none;
    }
  }
  .titlebar {
    grid-template-columns: minmax(136px, 1fr) min(38%, 455px) minmax(292px, 1fr);
    height: 46px;
    align-items: center;
  }
  @media (max-width: 710px) {
    .titlebar {
      grid-template-columns: minmax(75px, 1fr) min(37%, 245px) auto;
    }
  }
  @media (max-width: 565px) {
    .titlebar {
      grid-template-columns: 70px 92px minmax(199px, 1fr);
    }
    .window-controls button {
      width: 35px;
    }
  }
  @media (max-width: 385px) {
    .titlebar {
      grid-template-columns: 48px 36px auto;
    }
    .titlebar :global(.brand-mark),
    .tools .icon-button {
      display: none;
    }
  }
</style>
