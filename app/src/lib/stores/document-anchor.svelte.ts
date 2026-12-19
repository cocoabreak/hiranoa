import { createPaneScopedStore } from "./workspace.svelte";
import { viewMode } from "./history.svelte";
import type { Tab } from "$lib/types";

function createDocumentAnchorStore() {
  let pending = $state.raw<{
    tabId: string;
    path: string;
    mode: ReturnType<typeof viewMode>;
    anchor: string;
    valid(): boolean;
  }>();
  return {
    get pending() {
      return pending;
    },
    navigate(tab: Tab, anchor: string, valid: () => boolean) {
      pending = { tabId: tab.id, path: tab.path, mode: viewMode(tab), anchor, valid };
    },
    clear() {
      pending = undefined;
    },
  };
}
export const documentAnchorStore = createPaneScopedStore(createDocumentAnchorStore);
