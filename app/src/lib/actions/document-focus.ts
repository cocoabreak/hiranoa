import { flushSync } from "svelte";
import { annotationViews } from "$lib/stores/annotation-views";
import { lightboxStore } from "$lib/stores/lightbox.svelte";
import { pickerStore } from "$lib/stores/picker.svelte";
import { readingPositionStore } from "$lib/stores/reading-position.svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { uiStore } from "$lib/stores/ui.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { hasFocusTrap, leavePanelDrawer } from "./focus-trap";

export function canFocusDocument() {
  return (
    !!tabStore.activeTabId &&
    !annotationViews.get(workspaceStore.activePaneId)?.editing &&
    !uiStore.settingsPanelOpen &&
    !uiStore.aboutDialogOpen &&
    !uiStore.layoutsOpen &&
    !uiStore.gitHistory &&
    !lightboxStore.open &&
    !sessionRestorePromptStore.restoring
  );
}

export function acceptsDocumentFocus(event: KeyboardEvent) {
  const target = event.target;
  if (
    !(target instanceof HTMLElement) ||
    event.defaultPrevented ||
    event.metaKey ||
    event.isComposing ||
    event.keyCode === 229 ||
    target.isContentEditable ||
    pickerStore.mode ||
    !canFocusDocument()
  )
    return false;
  return (
    !target.matches("input, textarea, select") || target.matches("input[data-document-search]")
  );
}

export function focusDocument() {
  if (!canFocusDocument() || pickerStore.mode) return;
  const pane = workspaceStore.activePaneId;
  const view = readingPositionStore.active(pane);
  if (!view || view.tabId !== tabStore.activeTabId) return;
  if (hasFocusTrap()) {
    if (!leavePanelDrawer()) return;
    flushSync();
  }
  view.documentFocus.focus();
}

/** 履歴移動などによる内部の終了とは分け、検索 UI を閉じたときだけ本文へ渡す。 */
export function closeSearchAndFocus(pane: string) {
  const search = searchStore.forPane(pane);
  if (!search.open) return;
  const view =
    pane === workspaceStore.activePaneId && canFocusDocument()
      ? readingPositionStore.active(pane)
      : undefined;
  const block = view?.documentFocus.preferred();
  if (block) view?.retainSearchBlock(block);
  search.closeSearch();
  view?.documentFocus.focus({ block });
}
