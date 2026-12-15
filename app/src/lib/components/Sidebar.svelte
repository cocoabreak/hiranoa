<script lang="ts">
  import { explorerStore } from "$lib/stores/explorer.svelte";
  import {
    settingsStore,
    DEFAULT_SIDEBAR_WIDTH,
    MIN_PANEL_WIDTH,
    MAX_PANEL_WIDTH,
  } from "$lib/stores/settings.svelte";
  import { panels } from "$lib/actions/panels.svelte";
  import { openRecent } from "$lib/actions/recent-actions";
  import RecentItems from "./RecentItems.svelte";
  import { saveSettings } from "$lib/settings-store";
  import { parentDir } from "$lib/actions/security";
  import { isFileOutsideExplorerRoot } from "$lib/open-context";
  import { tabStore } from "$lib/stores/tab.svelte";
  import { runCommand } from "$lib/commands/registry";
  import FileTree from "./FileTree.svelte";
  import GlobalSearchPanel from "./GlobalSearchPanel.svelte";
  import LinkInspectorPanel from "./LinkInspectorPanel.svelte";
  import ResizeHandle from "./ResizeHandle.svelte";
  import { uiStore } from "$lib/stores/ui.svelte";
  import { FileArchive, FilePlus, FolderOpen, FolderUp, X } from "@lucide/svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  import { nativeDocumentPath } from "$lib/document-sources";

  const m = $derived(i18n.m);
  const activeTab = $derived(tabStore.tabs.find((tab) => tab.id === tabStore.activeTabId));
  const activeNativePath = $derived(
    activeTab?.document && activeTab.source
      ? nativeDocumentPath(activeTab.source, activeTab.document)
      : null
  );
  const activeFileOutsideRoot = $derived(
    !!activeNativePath && isFileOutsideExplorerRoot(activeNativePath, explorerStore.rootPath)
  );

  const heading = $derived(
    {
      explorer: m.sidebar.explorer,
      search: m.shell.search,
      links: m.sidebar.links,
      recent: m.shell.recent,
    }[uiStore.sidebarActiveTab]
  );

  function openContainingFolder() {
    if (activeNativePath) void openRecent("folders", parentDir(activeNativePath));
  }

  // ドラッグ中はローカルstateのみ更新し、settingsStoreへの反映はコミット時に限定する。
  // 毎フレームsettingsStoreを更新すると、MarkdownViewerのレンダリングeffectが
  // settingsStore.settings全体に依存しているため無関係な再レンダリングが発生し、
  // スクロール位置がリセットされてしまう。
  let width = $state(settingsStore.settings.sidebarWidth);

  // 起動時のloadSettings()完了（非同期）を含め、settingsStore側の変更にローカルstateを追従させる。
  $effect(() => {
    width = settingsStore.settings.sidebarWidth;
  });
</script>

<aside
  class="flex max-w-full shrink-0 flex-col border-r bg-panel print:hidden"
  aria-label={heading}
  style:width={panels.compact ? "min(310px, 78vw)" : width + "px"}
>
  <div class="panel-header gap-0.5 px-1.5">
    <h2 class="ml-1.5 min-w-0 flex-1 truncate font-semibold" title={heading}>{heading}</h2>
    {#if uiStore.sidebarActiveTab === "explorer"}
      <button
        class="icon-button"
        title={m.common.openFile}
        aria-label={m.common.openFile}
        onclick={() => runCommand("file.open")}><FilePlus size={15} /></button
      >
      <button
        class="icon-button"
        title={m.common.openFolder}
        aria-label={m.common.openFolder}
        onclick={() => runCommand("file.openFolder")}><FolderOpen size={15} /></button
      >
      {#if explorerStore.source && (width >= 216 || panels.compact)}
        <button
          class="icon-button"
          title={m.shell.archive}
          aria-label={m.shell.archive}
          onclick={() => runCommand("file.openArchive")}><FileArchive size={15} /></button
        >
      {/if}
    {/if}
    {#if panels.compact || uiStore.sidebarActiveTab !== "explorer"}
      <button
        class="icon-button"
        aria-label={m.shell.closeSidebar}
        title={m.shell.closeSidebar}
        onclick={() => panels.toggleSidebar()}><X size={15} /></button
      >
    {/if}
  </div>
  {#if uiStore.sidebarActiveTab === "explorer"}
    <div class="flex-1 overflow-y-auto py-1.5">
      {#if activeFileOutsideRoot}
        <button
          class="mx-auto my-1.5 flex min-h-9 w-[calc(100%-1.25rem)] items-center justify-center gap-2 rounded-md border px-2 text-xs font-medium text-primary hover:bg-accent"
          title={explorerStore.rootPath ? m.sidebar.outsideRoot : m.sidebar.noRootForFile}
          onclick={openContainingFolder}
          ><FolderUp size={15} />{m.sidebar.openContainingFolder}</button
        >
      {/if}
      {#if explorerStore.rootPath === null}
        <div class="mx-2.5 mt-4 flex flex-col gap-1 text-xs">
          <button
            class="flex min-h-8 items-center justify-center gap-2 rounded-md bg-accent font-medium text-primary hover:bg-primary hover:text-primary-foreground"
            onclick={() => runCommand("file.openFolder")}
            ><FolderOpen size={15} />{m.common.openFolder}</button
          >
          <button
            class="flex min-h-8 items-center justify-center gap-2 rounded-md text-muted-foreground hover:bg-accent hover:text-heading"
            onclick={() => runCommand("file.openArchive")}
            ><FileArchive size={15} />{m.shell.archive}</button
          >
        </div>
        <RecentItems sourcesOnly />
      {:else}
        <FileTree entries={explorerStore.tree} depth={0} />
      {/if}
    </div>
  {:else if uiStore.sidebarActiveTab === "search"}
    <div class="flex-1 overflow-y-auto"><GlobalSearchPanel /></div>
  {:else if uiStore.sidebarActiveTab === "links"}
    <div class="flex-1 overflow-hidden"><LinkInspectorPanel /></div>
  {:else}
    <div class="flex-1 overflow-y-auto"><RecentItems /></div>
  {/if}
</aside>
{#if !panels.compact}
  <ResizeHandle
    label={m.accessibility.resizeSidebar}
    edge="right"
    size={width}
    min={MIN_PANEL_WIDTH}
    max={MAX_PANEL_WIDTH}
    defaultSize={DEFAULT_SIDEBAR_WIDTH}
    onchange={(w) => (width = w)}
    oncommit={(w) => {
      settingsStore.setSidebarWidth(w);
      saveSettings();
    }}
  />
{/if}
