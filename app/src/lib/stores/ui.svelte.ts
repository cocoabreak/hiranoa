import type { DocumentRef } from "$lib/types";

export type SidebarTab = "explorer" | "search" | "links" | "recent";

function createUiStore() {
  let gitHistory = $state<{ document: DocumentRef; title: string } | null>(null);
  let settingsPanelOpen = $state(false);
  let aboutDialogOpen = $state(false);
  let layoutsOpen = $state(false);
  let widthDialog = $state<"panels" | "split" | null>(null);
  let temporarySidebar = $state(false);
  let sidebarActiveTab = $state<SidebarTab>("explorer");

  return {
    get gitHistory() {
      return gitHistory;
    },
    openGitHistory(document: DocumentRef, title: string) {
      gitHistory = { document: { ...document }, title };
    },
    closeGitHistory() {
      gitHistory = null;
    },
    get workspaceDialogOpen() {
      return layoutsOpen || !!widthDialog || !!gitHistory;
    },
    get widthDialog() {
      return widthDialog;
    },
    openWidthDialog(target: "panels" | "split") {
      widthDialog = target;
    },
    closeWidthDialog() {
      widthDialog = null;
    },
    get layoutsOpen() {
      return layoutsOpen;
    },
    openLayouts() {
      layoutsOpen = true;
    },
    closeLayouts() {
      layoutsOpen = false;
    },
    get settingsPanelOpen() {
      return settingsPanelOpen;
    },
    get aboutDialogOpen() {
      return aboutDialogOpen;
    },
    get temporarySidebar() {
      return temporarySidebar;
    },
    set temporarySidebar(open: boolean) {
      temporarySidebar = open;
    },
    get sidebarActiveTab() {
      return sidebarActiveTab;
    },
    openSettings() {
      settingsPanelOpen = true;
    },
    closeSettings() {
      settingsPanelOpen = false;
    },
    openAbout() {
      aboutDialogOpen = true;
    },
    closeAbout() {
      aboutDialogOpen = false;
    },
    setSidebarActiveTab(tab: SidebarTab) {
      sidebarActiveTab = tab;
    },
  };
}

export const uiStore = createUiStore();
