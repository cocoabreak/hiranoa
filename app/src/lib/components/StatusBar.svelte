<script lang="ts">
  import { tabStore } from "$lib/stores/tab.svelte";
  import { settingsStore } from "$lib/stores/settings.svelte";
  import { readingStatsStore } from "$lib/stores/reading-stats.svelte";
  import { Eye, CodeXml, FileText, BookOpenText, FolderOpen, Minus, Plus } from "@lucide/svelte";
  import { runCommand } from "$lib/commands/registry";
  import { aboutBuildInfo } from "$lib/about-info";
  import { MAX_CONTENT_ZOOM, MIN_CONTENT_ZOOM } from "$lib/stores/settings.svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  import { toggleActiveSourceView } from "$lib/actions/view-actions";

  const m = $derived(i18n.m);
  const activeTab = $derived(tabStore.tabs.find((t) => t.id === tabStore.activeTabId));
  const isSourceView = $derived((activeTab?.viewMode ?? "rendered") === "source");

  const readingLabel = $derived.by(() => {
    const stats = readingStatsStore.stats;
    if (!stats) return null;
    const countLabel = stats.isCjk
      ? m.statusBar.charCount(stats.charCount.toLocaleString())
      : m.statusBar.wordCount(String(stats.wordCount));
    return m.statusBar.readingTime(countLabel, stats.minutes);
  });

  const path = $derived(activeTab?.displayPath ?? activeTab?.path ?? "");
</script>

<footer
  class="flex h-7 shrink-0 items-center gap-3 border-t bg-chrome px-3 text-xs text-muted-foreground print:hidden"
>
  {#if activeTab}
    <span class="flex min-w-0 items-center gap-1.5 text-foreground" title={path}>
      <FileText size={13} /><span class="truncate" dir="rtl"><bdi>{path}</bdi></span>
    </span>
    {#if readingLabel}
      <span
        class="flex shrink-0 items-center gap-1.5 max-[700px]:hidden"
        title={m.statusBar.readingTimeTooltip}><BookOpenText size={14} />{readingLabel}</span
      >
    {/if}
  {:else}
    <span class="flex items-center gap-1.5"><BookOpenText size={14} />{m.shell.readOnly}</span>
    <span class="flex items-center gap-1.5 border-l pl-3 max-[500px]:hidden">
      <span class="size-1.5 rounded-full bg-primary"></span>{m.statusBar.ready}
    </span>
  {/if}

  <div class="flex-1"></div>

  {#if activeTab && (activeTab.renderMode ?? "full") === "full"}
    <button
      type="button"
      class="flex shrink-0 items-center gap-1 text-primary hover:text-heading"
      aria-pressed={isSourceView}
      aria-label={isSourceView ? m.statusBar.switchToRendered : m.statusBar.switchToSource}
      title={isSourceView ? m.statusBar.switchToRendered : m.statusBar.switchToSource}
      onclick={toggleActiveSourceView}
    >
      {#if isSourceView}<CodeXml size={14} />{:else}<Eye size={14} />{/if}
      {isSourceView ? m.statusBar.sourceView : m.statusBar.renderedView}
    </button>
    {#if !isSourceView && settingsStore.settings.renderers.mermaid}
      <label class="inline-flex shrink-0 items-center gap-1">
        <span class="max-[515px]:hidden">Mermaid</span>
        <select
          aria-label={m.statusBar.mermaidLayout}
          class="cursor-pointer bg-chrome text-foreground"
          value={activeTab.mermaidLayout ?? "auto"}
          onchange={(e) => {
            const value = e.currentTarget.value;
            if (activeTab)
              tabStore.updateTab(activeTab.id, {
                mermaidLayout: value === "elk" || value === "dagre" ? value : undefined,
              });
          }}
        >
          <option value="auto">{m.statusBar.autoLayout}</option>
          <option value="elk">ELK</option>
          <option value="dagre">Dagre</option>
        </select>
      </label>
    {/if}
  {/if}

  {#if activeTab}
    <div class="flex items-center">
      <button
        class="icon-button h-5 w-5"
        title={m.commands.zoomOut}
        aria-label={m.commands.zoomOut}
        disabled={settingsStore.settings.contentZoom <= MIN_CONTENT_ZOOM}
        onclick={() => runCommand("view.zoomOut")}><Minus size={13} /></button
      >
      <button
        class="w-10 hover:text-heading"
        title={m.statusBar.zoomResetTooltip}
        aria-label={m.commands.zoomReset}
        onclick={() => runCommand("view.zoomReset")}>{settingsStore.settings.contentZoom}%</button
      >
      <button
        class="icon-button h-5 w-5"
        title={m.commands.zoomIn}
        aria-label={m.commands.zoomIn}
        disabled={settingsStore.settings.contentZoom >= MAX_CONTENT_ZOOM}
        onclick={() => runCommand("view.zoomIn")}><Plus size={13} /></button
      >
    </div>
  {:else}
    <button
      class="flex items-center gap-1 hover:text-primary max-[370px]:hidden"
      onclick={() => runCommand("file.openFolder")}
    >
      <FolderOpen size={13} />{m.common.openFolder}
    </button>
    <button
      class="hover:text-primary"
      title={m.commands.about}
      onclick={() => runCommand("help.about")}>Hiranoa {aboutBuildInfo.appVersion}</button
    >
  {/if}
</footer>
