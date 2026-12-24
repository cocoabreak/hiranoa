<script lang="ts">
  import { LogicalPosition } from "@tauri-apps/api/dpi";
  import { Menu, MenuItem } from "@tauri-apps/api/menu";
  import { tick, untrack } from "svelte";
  import { openOtherPaneLabel } from "$lib/pane-labels";
  import { captureOpenTarget, captureOtherTarget } from "$lib/actions/workspace-actions";
  import { explorerStore } from "$lib/stores/explorer.svelte";
  import { settingsStore } from "$lib/stores/settings.svelte";
  import { openExternalEditor, openSourceMarkdown } from "$lib/actions/file-actions";
  import { toggleDirectory } from "$lib/actions/explorer-actions";
  import { registerExplorerTree } from "$lib/actions/explorer-focus";
  import { visibleTree, restoreRow, type TreeRow } from "./explorer-tree";
  import type { FileEntry } from "$lib/types";
  import { i18n } from "$lib/i18n/index.svelte";
  import { nativeDocumentPath } from "$lib/document-sources";
  import FileName from "./FileName.svelte";

  const m = $derived(i18n.m);

  // 深い階層でも開閉記号と名前のための幅を確保する。
  const indent = (depth: number, directory = false) =>
    `min(${depth * 12 + (directory ? 8 : 22)}px, 100% - ${directory ? 7 : 6}rem)`;

  async function handleFileClick(entry: FileEntry, other = false) {
    const target = other ? captureOtherTarget() : captureOpenTarget();
    try {
      const source = explorerStore.source;
      if (!source) throw new Error("ドキュメントソースが見つかりません");
      await openSourceMarkdown(entry.document, source, undefined, target);
    } catch (err) {
      alert(m.dialog.openFileFailed(entry.path, err));
    }
  }

  async function handleContextMenu(entry: FileEntry, position?: LogicalPosition) {
    const source = explorerStore.source;
    if (!source) return;
    const path = nativeDocumentPath(source, entry.document);
    try {
      const menu = await Menu.new({
        items: [
          await MenuItem.new({
            text: openOtherPaneLabel(),
            action: () => {
              const target = captureOtherTarget();
              void openSourceMarkdown(entry.document, source, undefined, target);
            },
          }),
          ...(path && source.capabilities.externalEditor
            ? [
                await MenuItem.new({
                  text: m.contextMenu.openExternalEditor,
                  action: () => openExternalEditor(path),
                }),
              ]
            : []),
        ],
      });
      await menu.popup(position);
    } catch (err) {
      console.error("コンテキストメニューの表示に失敗しました:", err);
    }
  }

  const id = $props.id();
  let tree: HTMLDivElement;
  const model = $derived(
    visibleTree(
      explorerStore.tree,
      explorerStore.expandedDirs,
      explorerStore.loadingDirs,
      settingsStore.settings.showHiddenFiles
    )
  );
  let previous: ReturnType<typeof visibleTree> | undefined;

  function revealRow(item: HTMLElement) {
    item.firstElementChild?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  function focusRow(row: TreeRow | undefined, revealIfFocused = false) {
    if (!row) return;
    const item = tree.querySelector<HTMLElement>(`[data-tree-index="${row.index}"]`);
    if (!item) return;
    // ホイールで画面外へ移った行に再度 Home / End を押しても focus は発火しない。
    if (item !== document.activeElement) item.focus({ preventScroll: true });
    else if (revealIfFocused) revealRow(item);
  }

  // 同じパスの再取得では DOM を再利用する。行が消える前にツリー内にいた場合だけ移動する。
  $effect.pre(() => {
    const next = model;
    const path = untrack(() => explorerStore.focusPath);
    const row = restoreRow(next, previous, path);
    previous = next;
    explorerStore.focusPath = row?.entry.path ?? null;
    const active = document.activeElement;
    if (!tree?.contains(active)) return;
    void tick().then(() => {
      if (
        !tree ||
        next !== model ||
        (document.activeElement !== active && document.activeElement !== document.body)
      )
        return;
      if (row) focusRow(row);
      else tree.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    });
  });

  function activate(row: TreeRow, other: boolean) {
    if (row.entry.isDir) void toggleDirectory(row.entry);
    else void handleFileClick(row.entry, other);
  }

  function keydown(event: KeyboardEvent & { currentTarget: HTMLElement }, row: TreeRow) {
    if (
      event.target !== event.currentTarget ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const { key, shiftKey } = event;
    if (shiftKey && key !== "Enter" && key !== "F10") return;
    const { order } = model;
    switch (key) {
      case "ArrowUp":
        focusRow(order[row.index - 1]);
        break;
      case "ArrowDown":
        focusRow(order[row.index + 1]);
        break;
      case "Home":
        focusRow(order[0], true);
        break;
      case "End":
        focusRow(order.at(-1), true);
        break;
      case "ArrowRight":
        if (row.expanded) focusRow(row.children[0]);
        else if (row.entry.isDir) void toggleDirectory(row.entry);
        break;
      case "ArrowLeft":
        if (row.expanded) void toggleDirectory(row.entry);
        else if (row.parent) focusRow(row.parent);
        break;
      case "Enter":
      case " ":
        if (!event.repeat) activate(row, shiftKey);
        break;
      case "F10":
        if (!shiftKey || row.entry.isDir) return;
        if (!event.repeat) {
          const bounds = event.currentTarget.getBoundingClientRect();
          void handleContextMenu(row.entry, new LogicalPosition(bounds.left, bounds.bottom));
        }
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#snippet level(rows: TreeRow[], depth: number)}
  {#each rows as row, position (row.entry.path)}
    {@const entry = row.entry}
    {@const empty = row.expanded && !row.loading && !row.children.length}
    {@const description = id + "-empty-" + row.index}
    <!-- APG Tree View の非選択ノード。移動だけで文書を選択しないため aria-selected は付けない。 -->
    <!-- svelte-ignore a11y_role_has_required_aria_props -->
    <div
      role="treeitem"
      aria-label={entry.name}
      aria-level={depth + 1}
      aria-posinset={position + 1}
      aria-setsize={rows.length}
      aria-expanded={entry.isDir ? row.expanded : undefined}
      aria-busy={row.loading || undefined}
      aria-describedby={empty ? description : undefined}
      data-tree-index={row.index}
      tabindex={explorerStore.focusPath === entry.path ? 0 : -1}
      onfocus={(event) => {
        explorerStore.focusPath = entry.path;
        revealRow(event.currentTarget);
      }}
      onkeydown={(event) => keydown(event, row)}
      onclick={(event) => {
        event.stopPropagation();
        focusRow(row);
        activate(row, event.shiftKey);
      }}
      oncontextmenu={(event) => {
        event.stopPropagation();
        if (entry.isDir) return;
        event.preventDefault();
        focusRow(row);
        void handleContextMenu(entry);
      }}
    >
      <div
        data-tree-row
        class="flex w-full cursor-pointer items-center gap-1 rounded py-0.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
        style="padding-left: {indent(depth, entry.isDir)}; padding-right: 8px"
      >
        {#if entry.isDir}
          <span aria-hidden="true" class="shrink-0 text-muted-foreground"
            >{row.expanded ? "▾" : "▸"}</span
          >
        {/if}
        <FileName name={entry.name} />
      </div>
      {#if row.expanded}
        {#if row.children.length}
          <div role="group">{@render level(row.children, depth + 1)}</div>
        {:else}
          <p
            id={description}
            role="status"
            class="py-0.5 text-xs text-muted-foreground"
            style:padding-left={indent(depth + 1)}
          >
            {row.loading ? m.common.loading : m.sidebar.emptyFolder}
          </p>
        {/if}
      {/if}
    </div>
  {/each}
{/snippet}

<div role="tree" aria-label={m.sidebar.explorer} bind:this={tree} use:registerExplorerTree>
  {#if model.roots.length}
    {@render level(model.roots, 0)}
  {:else}
    <!-- 空の案内にも選択状態はない。 -->
    <!-- svelte-ignore a11y_role_has_required_aria_props -->
    <div
      role="treeitem"
      tabindex="0"
      aria-disabled="true"
      class="px-2 py-0.5 text-xs text-muted-foreground"
    >
      {m.sidebar.emptyFolder}
    </div>
  {/if}
</div>

<style>
  /* 子グループ全体ではなく、操作している行だけを囲む。 */
  [role="treeitem"][data-tree-index]:focus-visible {
    outline: none;
  }
  [role="treeitem"]:focus-visible > [data-tree-row] {
    outline: 2px solid hsl(var(--ring));
    outline-offset: -2px;
  }
  [data-tree-row]:global([data-name-visible]) {
    position: relative;
  }
  [data-tree-row]:global([data-name-visible])::before {
    content: "";
    position: absolute;
    inset-block: 20%;
    left: 3px;
    border-left: 3px solid hsl(var(--ring));
    pointer-events: none;
  }
  @media (forced-colors: active) {
    [data-tree-row]:global([data-name-visible])::before {
      border-color: Highlight;
    }
    [role="treeitem"]:focus-visible > [data-tree-row] {
      outline-color: Highlight;
    }
  }
</style>
