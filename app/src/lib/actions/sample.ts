import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import { contentStore } from "$lib/stores/content.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import ja from "$lib/samples/ja.md?raw";
import en from "$lib/samples/en.md?raw";

/** ホーム専用。ファイルやフォルダーへのアクセス権を発行しない。 */
export function openSample() {
  if (
    tabStore.allTabs.length ||
    sessionRestorePromptStore.visible ||
    sessionRestorePromptStore.restoring
  )
    return;
  workspaceStore.beginRequest(workspaceStore.activePaneId);
  const path = "hiranoa:sample/" + i18n.locale;
  const title = i18n.m.shell.sampleTitle;
  contentStore.set(path, {
    raw: i18n.locale === "ja" ? ja : en,
    safeOutline: [],
    safeOutlineTruncated: false,
  });
  tabStore.addOrActivate({
    id: crypto.randomUUID(),
    sample: true,
    path,
    displayPath: title,
    title,
  });
}
