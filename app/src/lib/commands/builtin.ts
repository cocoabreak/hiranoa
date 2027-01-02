import { openOtherPaneLabel, moveOtherPaneLabel } from "$lib/pane-labels";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import {
  copyTabToOther,
  splitView,
  unsplitView,
  focusOtherPane,
  moveTabToOther,
} from "$lib/actions/workspace-actions";
import { registerCommand } from "./registry";
import { canFocusDocument, focusDocument } from "$lib/actions/document-focus";
import { canReorderTab, reorderTab, tabMoves } from "$lib/actions/tab-reorder";
import { switchTab } from "$lib/actions/tab-feedback";
import { openArchiveDialog, openFileDialog, openFolderDialog } from "$lib/actions/dialog-actions";
import { openExternalEditor } from "$lib/actions/file-actions";
import { historyCandidate, navigateHistory } from "$lib/actions/history-actions";
import { tabStore } from "$lib/stores/tab.svelte";
import { settingsStore } from "$lib/stores/settings.svelte";
import { uiStore } from "$lib/stores/ui.svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { panels } from "$lib/actions/panels.svelte";
import { canShowPanel } from "$lib/actions/focus-trap";
import { saveSettings } from "$lib/settings-store";
import { closeFolder } from "$lib/actions/explorer-actions";
import { toggleActiveSourceView } from "$lib/actions/view-actions";
import { i18n } from "$lib/i18n/index.svelte";
import { readingMessages } from "$lib/i18n/reading";
import { pickerStore } from "$lib/stores/picker.svelte";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { reopenRecentlyClosedTab } from "$lib/actions/tab-actions";
import { copyReference } from "$lib/actions/reference-copy";
import type { ReferenceFormat, ReferenceTarget } from "$lib/reference-copy";

function activeReferenceTarget(): ReferenceTarget | null {
  const tab = tabStore.tabs.find((candidate) => candidate.id === tabStore.activeTabId);
  return tab?.document && tab.source
    ? { document: tab.document, source: tab.source, title: tab.title }
    : null;
}

registerCommand({
  id: "history.compare",
  label: () => (activeReferenceTarget()?.source.kind === "native" ? i18n.m.gitHistory.open : null),
  run: () => {
    const target = activeReferenceTarget();
    if (target?.source.kind === "native" && !sessionRestorePromptStore.restoring)
      uiStore.openGitHistory(target.document, target.title);
  },
});

registerCommand({
  id: "workspace.layouts",
  label: () => i18n.m.layouts.title,
  run: () => {
    if (!sessionRestorePromptStore.visible && !sessionRestorePromptStore.restoring)
      uiStore.openLayouts();
  },
});

function registerDocumentReferenceCommand(
  id: string,
  format: ReferenceFormat,
  label: () => string
): void {
  registerCommand({
    id,
    label: () => (activeReferenceTarget() ? label() : null),
    run: async () => {
      const target = activeReferenceTarget();
      if (target) await copyReference(format, target);
    },
  });
}

registerCommand({
  id: "quickOpen.open",
  label: () => i18n.m.commands.quickOpen,
  run: () => pickerStore.openQuickOpen(),
});
registerCommand({
  id: "readingGuide.open",
  label: () => i18n.m.commands.readingGuide,
  run: () => pickerStore.openReadingGuide(),
});

registerDocumentReferenceCommand(
  "reference.copyWiki",
  "wiki",
  () => i18n.m.commands.copyWikiReference
);
registerDocumentReferenceCommand(
  "reference.copyMarkdown",
  "markdown",
  () => i18n.m.commands.copyMarkdownReference
);
registerDocumentReferenceCommand(
  "reference.copyPath",
  "path",
  () => i18n.m.commands.copyPathReference
);
registerCommand({
  id: "commandPalette.open",
  label: () => i18n.m.commands.commandPalette,
  run: () => pickerStore.openCommandPalette(),
});

registerCommand({ id: "file.open", label: () => i18n.m.commands.openFile, run: openFileDialog });
registerCommand({
  id: "file.openFolder",
  label: () => i18n.m.commands.openFolder,
  run: openFolderDialog,
});
registerCommand({
  id: "file.openArchive",
  label: () => i18n.m.commands.openArchive,
  run: openArchiveDialog,
});
registerCommand({
  id: "file.closeFolder",
  label: () => i18n.m.commands.closeExplorer,
  run: closeFolder,
});
registerCommand({
  id: "file.openExternalEditor",
  label: () => i18n.m.commands.openExternalEditor,
  run: () => openExternalEditor(),
});

registerCommand({
  id: "tab.close",
  label: () => i18n.m.commands.closeTab,
  run: () => {
    const active = tabStore.tabs.find((t) => t.id === tabStore.activeTabId);
    if (active) tabStore.closeAndUnwatch(active.id);
  },
});
registerCommand({
  id: "tab.reopenClosed",
  label: () => i18n.m.commands.reopenClosedTab,
  run: async () => {
    await reopenRecentlyClosedTab();
  },
});
registerCommand({
  id: "tab.togglePin",
  label: () => {
    const active = tabStore.tabs.find((tab) => tab.id === tabStore.activeTabId);
    return active?.pinned ? i18n.m.commands.unpinTab : i18n.m.commands.pinTab;
  },
  run: () => {
    if (tabStore.activeTabId) tabStore.togglePin(tabStore.activeTabId);
  },
});
for (const move of tabMoves) {
  registerCommand({
    id: `tab.${move}`,
    label: () => i18n.m.tabs[move],
    enabled: () => canReorderTab(move),
    run: () => reorderTab(move),
  });
}
registerCommand({
  id: "tab.closeOthers",
  label: () => i18n.m.commands.closeOtherTabs,
  run: async () => {
    if (tabStore.activeTabId) await tabStore.closeOthers(tabStore.activeTabId);
  },
});
registerCommand({
  id: "tab.closeToRight",
  label: () => i18n.m.commands.closeTabsToRight,
  run: async () => {
    if (tabStore.activeTabId) await tabStore.closeToRight(tabStore.activeTabId);
  },
});
registerCommand({
  id: "tab.next",
  label: () => i18n.m.commands.nextTab,
  run: () => switchTab("next"),
});
registerCommand({
  id: "tab.prev",
  label: () => i18n.m.commands.previousTab,
  run: () => switchTab("prev"),
});
for (let i = 0; i < 9; i++) {
  registerCommand({ id: `tab.jumpTo:${i}`, run: () => switchTab(i) });
}

registerCommand({
  id: "export.print",
  label: () => i18n.m.commands.print,
  run: async () => {
    // 印刷時のみ必要なモジュールなので、コンテキストメニュー側と同様に遅延ロードする
    const { printDocument } = await import("$lib/actions/export-actions");
    await printDocument();
  },
});

registerCommand({
  id: "nav.back",
  label: () => (historyCandidate(-1) ? i18n.m.commands.back : null),
  run: () => void navigateHistory(-1),
});
registerCommand({
  id: "nav.forward",
  label: () => (historyCandidate(1) ? i18n.m.commands.forward : null),
  run: () => void navigateHistory(1),
});

registerCommand({
  id: "panel.toggleSidebar",
  label: () => i18n.m.commands.toggleSidebar,
  run: () => panels.toggleSidebar(),
});
function showWidthDialog(target: "panels" | "split") {
  if (!sessionRestorePromptStore.restoring && !uiStore.workspaceDialogOpen && canShowPanel())
    uiStore.openWidthDialog(target);
}
registerCommand({
  id: "panel.adjustWidths",
  label: () => i18n.m.panelWidths.command,
  run: () => showWidthDialog("panels"),
});
registerCommand({
  id: "view.adjustSplit",
  label: () => (workspaceStore.paneIds.length === 2 ? i18n.m.split.command : null),
  run: () => showWidthDialog("split"),
});
registerCommand({
  id: "panel.toggleToc",
  label: () => i18n.m.commands.toggleToc,
  run: () => panels.toggleToc(),
});
registerCommand({
  id: "view.focusDocument",
  label: () => readingMessages[i18n.locale].focusDocument,
  enabled: canFocusDocument,
  run: focusDocument,
});
registerCommand({
  id: "view.toggleSource",
  label: () => i18n.m.commands.toggleSource,
  run: toggleActiveSourceView,
});

registerCommand({
  id: "settings.open",
  label: () => i18n.m.commands.openSettings,
  run: () => uiStore.openSettings(),
});
registerCommand({ id: "settings.close", run: () => uiStore.closeSettings() });
registerCommand({
  id: "help.about",
  label: () => i18n.m.commands.about,
  run: () => uiStore.openAbout(),
});

registerCommand({
  id: "search.open",
  label: () => i18n.m.commands.findInPage,
  run: () => searchStore.openSearch(),
});

registerCommand({
  id: "globalSearch.open",
  label: () => i18n.m.commands.searchInExplorer,
  run: () => panels.show("search"),
});

registerCommand({
  id: "view.zoomIn",
  label: () => i18n.m.commands.zoomIn,
  run: () => {
    settingsStore.zoomIn();
    saveSettings();
  },
});
registerCommand({
  id: "view.zoomOut",
  label: () => i18n.m.commands.zoomOut,
  run: () => {
    settingsStore.zoomOut();
    saveSettings();
  },
});
registerCommand({
  id: "view.zoomReset",
  label: () => i18n.m.commands.zoomReset,
  run: () => {
    settingsStore.resetZoom();
    saveSettings();
  },
});

registerCommand({
  id: "view.split",
  label: () =>
    workspaceStore.paneIds.length === 1 && tabStore.activeTabId ? i18n.m.split.split : null,
  run: splitView,
});
registerCommand({
  id: "view.unsplit",
  label: () => (workspaceStore.paneIds.length === 2 ? i18n.m.split.unsplit : null),
  run: unsplitView,
});
registerCommand({
  id: "view.focusOther",
  label: () => (workspaceStore.paneIds.length === 2 ? i18n.m.split.focus : null),
  run: focusOtherPane,
});
registerCommand({
  id: "view.moveTabOther",
  label: () =>
    workspaceStore.paneIds.length === 2 && tabStore.activeTabId ? moveOtherPaneLabel() : null,
  run: () => {
    if (tabStore.activeTabId) moveTabToOther(workspaceStore.activePaneId, tabStore.activeTabId);
  },
});

registerCommand({
  id: "view.openTabOther",
  label: () =>
    workspaceStore.paneIds.length === 2 && tabStore.activeTabId ? openOtherPaneLabel() : null,
  run: () => {
    if (tabStore.activeTabId) copyTabToOther(workspaceStore.activePaneId, tabStore.activeTabId);
  },
});
