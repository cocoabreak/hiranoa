<script lang="ts">
  import { FileArchive, FileText, Folder, X } from "@lucide/svelte";
  import { openRecent, removeRecent, type RecentGroup } from "$lib/actions/recent-actions";
  import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
  import { recentStore } from "$lib/stores/recent.svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  let { preview = false, sourcesOnly = false }: { preview?: boolean; sourcesOnly?: boolean } =
    $props();
  const m = $derived(i18n.m);
  const groups: RecentGroup[] = ["files", "folders", "archives"];
  const labels = $derived({
    files: m.viewer.recentFiles,
    folders: m.sidebar.recentFolders,
    archives: m.sidebar.recentArchives,
  });
  const icons = { files: FileText, folders: Folder, archives: FileArchive };
  const items = $derived.by(() => {
    const rows = groups
      .filter((group) => !sourcesOnly || group !== "files")
      .flatMap((group) => recentStore[group].map((entry) => ({ ...entry, group })));
    return preview ? rows.slice(0, 3) : rows;
  });
</script>

{#each items as item, index (item.group + item.path)}
  {@const Icon = icons[item.group]}
  {#if !preview && items[index - 1]?.group !== item.group}
    <h3 class="px-3 pb-1 pt-4 text-xs font-medium text-muted-foreground">{labels[item.group]}</h3>
  {/if}
  <div class="row group" class:preview>
    <button
      class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      disabled={sessionRestorePromptStore.restoring}
      title={item.path}
      onclick={() => openRecent(item.group, item.path)}
    >
      <Icon size={preview ? 18 : 15} class="text-primary" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[13px] font-medium">{item.title}</span>
        <span class="block truncate text-[11px] text-muted-foreground" dir="rtl"
          ><bdi>{item.path}</bdi></span
        >
      </span>
    </button>
    <button
      class="icon-button opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
      title={m.common.removeFromHistory}
      aria-label={m.common.removeFromHistory + " " + item.title}
      onclick={() => removeRecent(item.group, item.path)}><X size={14} /></button
    >
  </div>
{:else}
  {#if !sourcesOnly}<p class="p-3 text-xs text-muted-foreground">{m.shell.emptyRecent}</p>{/if}
{/each}

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 4px 4px 9px;
    min-height: 46px;
    margin: 0 4px;
    border-radius: var(--radius);
  }
  .row:hover {
    background: hsl(var(--accent));
  }
  .preview {
    min-height: 48px;
    margin: 0;
    border-radius: 0;
  }
  .preview + .preview {
    border-top: 1px solid hsl(var(--hairline));
  }
  .preview:hover {
    border-radius: var(--radius);
    background: hsl(var(--panel));
  }
</style>
