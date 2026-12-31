import { explorerStore } from "$lib/stores/explorer.svelte";
import { globalSearchStore } from "$lib/stores/global-search.svelte";
import { settingsStore } from "$lib/stores/settings.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { uiStore, type SidebarTab } from "$lib/stores/ui.svelte";
import { saveSettings } from "$lib/settings-store";

// ホームや狭いウィンドウで一時的に開いたパネルは、通常表示の設定に保存しない。
let compact = $state(false);
let compactToc = $state(false);
let tocDrawerOpen = $state(false);
let tocTab = $state<"toc" | "notes">("toc");
const home = $derived(!tabStore.allTabs.length && !explorerStore.rootPath);
const transient = $derived(compact || home);
const visible = $derived(
  transient ? uiStore.temporarySidebar : settingsStore.settings.sidebarVisible
);

function setVisible(next: boolean) {
  if (transient) uiStore.temporarySidebar = next;
  else if (next !== settingsStore.settings.sidebarVisible) {
    settingsStore.setSidebarVisible(next);
    void saveSettings();
  }
}

function show(tab: SidebarTab) {
  tocDrawerOpen = false;
  uiStore.setSidebarActiveTab(tab);
  setVisible(true);
  if (tab === "search") globalSearchStore.openSearch();
}

export const panels = {
  setWidth(panel: "sidebar" | "toc", width: number) {
    if (panel === "sidebar") {
      if (width === settingsStore.settings.sidebarWidth) return;
      settingsStore.setSidebarWidth(width);
    } else {
      if (width === settingsStore.settings.tocWidth) return;
      settingsStore.setTocWidth(width);
    }
    void saveSettings();
  },
  get visible() {
    return visible;
  },
  get compact() {
    return compact;
  },
  get compactToc() {
    return compactToc;
  },
  get tocTab() {
    return tocTab;
  },
  selectToc(tab: "toc" | "notes") {
    tocTab = tab;
    if (compact) uiStore.temporarySidebar = false;
    tocDrawerOpen = compactToc;
    if (!settingsStore.settings.tocVisible) {
      settingsStore.toggleToc();
      void saveSettings();
    }
  },
  get tocDrawerOpen() {
    return tocDrawerOpen;
  },
  get tocVisible() {
    return compactToc ? tocDrawerOpen : settingsStore.settings.tocVisible;
  },
  layout(narrow: boolean, tocAsDrawer: boolean) {
    if (narrow !== compact) uiStore.temporarySidebar = false;
    if (compactToc !== tocAsDrawer) tocDrawerOpen = false;
    compact = narrow;
    compactToc = tocAsDrawer;
  },
  show,
  toggleSidebar(tab: SidebarTab = uiStore.sidebarActiveTab) {
    if (visible && uiStore.sidebarActiveTab === tab) setVisible(false);
    else show(tab);
  },
  dismissTemporary() {
    uiStore.temporarySidebar = false;
  },
  closeTocDrawer() {
    tocDrawerOpen = false;
  },
  toggleToc() {
    if (compactToc) {
      if (compact) uiStore.temporarySidebar = false;
      tocDrawerOpen = !tocDrawerOpen;
      if (settingsStore.settings.tocVisible) return;
    }
    settingsStore.toggleToc();
    void saveSettings();
  },
};
