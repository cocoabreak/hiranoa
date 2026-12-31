<script lang="ts">
  import PickerDialog from "$lib/components/PickerDialog.svelte";
  import { shortcutForCommand } from "$lib/commands/keymap";
  import { listPaletteCommands, runCommand } from "$lib/commands/registry";
  import { isTabReorderCommand } from "$lib/actions/tab-reorder";
  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { tabStore } from "$lib/stores/tab.svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  import type { PickerItem } from "$lib/picker/picker-match";
  import { pickerStore } from "$lib/stores/picker.svelte";

  const m = $derived(i18n.m);
  const items = $derived(
    listPaletteCommands().map((command) => ({
      ...command,
      detail: command.id,
      shortcut: shortcutForCommand(command.id),
    }))
  );

  let focusDocument = false;
  function runItem(item: PickerItem): void {
    const paneId = workspaceStore.activePaneId;
    const tabId = tabStore.activeTabId;
    focusDocument = item.id === "view.focusDocument";
    pickerStore.close();
    queueMicrotask(() => {
      if (
        focusDocument &&
        (workspaceStore.activePaneId !== paneId || tabStore.activeTabId !== tabId)
      )
        return;
      if (
        isTabReorderCommand(item.id) ||
        item.id === "tab.next" ||
        item.id === "tab.prev" ||
        item.id === "view.adjustSplit"
      ) {
        if (!workspaceStore.hasPane(paneId) || tabStore.forPane(paneId).activeTabId !== tabId)
          return;
        // 直前に別ペインへ移したとき、閉じたパレットのフォーカス復帰で
        // 移動元のボタンがペインを切り替えるため、選択時の対象に戻す。
        if (workspaceStore.activePaneId !== paneId) {
          workspaceStore.activate(paneId);
          workspaceStore.root(paneId)?.focus({ preventScroll: true });
        }
      }
      runCommand(item.id);
    });
  }
</script>

<PickerDialog
  title={m.picker.commandPaletteTitle}
  placeholder={m.picker.commandPalettePlaceholder}
  {items}
  loadingMessage={m.picker.loading}
  emptyMessage={m.picker.noResults}
  noResultsMessage={m.picker.noResults}
  onselect={runItem}
  restoreFocus={() => !focusDocument}
  onclose={() => pickerStore.close()}
/>
