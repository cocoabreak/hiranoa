import { tick } from "svelte";
import { panels } from "./panels.svelte";
import { captureOpenTarget } from "./workspace-actions";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { withRegisteredArchive, releaseArchive, ensureWatch } from "$lib/document-resources";
import { invoke } from "@tauri-apps/api/core";
import { explorerStore } from "$lib/stores/explorer.svelte";
import { settingsStore } from "$lib/stores/settings.svelte";
import { recentStore } from "$lib/stores/recent.svelte";
import { saveRecent } from "$lib/recent-store";
import { openMarkdownFile } from "$lib/actions/file-actions";
import { syncDirWatches } from "$lib/actions/explorer-actions";
import { focusExplorerTree, watchExplorerFocus } from "./explorer-focus";
import { canShowPanel, captureFocusReturn } from "./focus-trap";
import { authorizeArchivePath, authorizeFolderPath } from "$lib/actions/security";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import { listSourceEntries, registerNativeSource, rootDocument } from "$lib/document-sources";
/** ファイル選択ダイアログを開き、選択されたMarkdownファイルをタブで開く */
export async function openFileDialog(): Promise<void> {
  const target = captureOpenTarget();
  let selectedPath = "";
  try {
    const path = await invoke<string | null>("pick_markdown_file");
    if (!path) return;
    selectedPath = path;
    await openMarkdownFile(path, target);
    // 明示的にファイルを開いたら、前回セッションの復元プロンプトは閉じる
    sessionRestorePromptStore.hide();
  } catch (err) {
    alert(i18n.m.dialog.openFileFailed(selectedPath, err));
  }
}

// 先に選んだフォルダーの一覧が後から届いても、最後の選択だけを反映する。
let folderRequest = 0;

async function loadFolder(path: string): Promise<"opened" | "denied" | "superseded"> {
  const request = ++folderRequest;
  const version = workspaceStore.layoutVersion;
  let expectedRoot = explorerStore.rootDocument;
  const current = () =>
    request === folderRequest &&
    version === workspaceStore.layoutVersion &&
    expectedRoot === explorerStore.rootDocument;
  try {
    const allowed = await authorizeFolderPath(path);
    if (!current()) return "superseded";
    if (!allowed) return "denied";
    // ルート直下1階層のみ読み込む。サブフォルダは展開時に遅延取得する
    const source = await registerNativeSource(path);
    if (!current()) return "superseded";
    const tree = await listSourceEntries(
      rootDocument(source),
      settingsStore.settings.respectGitignore
    );
    if (!current()) return "superseded";
    const previousSource = explorerStore.source;
    explorerStore.setRoot(path, tree, source);
    expectedRoot = explorerStore.rootDocument;
    await releaseArchive(previousSource, () => tabStore.allTabs);
    // 表示中レベル（この時点ではルートのみ）のファイル増減監視を張り直す
    await syncDirWatches();
    if (!current()) return "superseded";
  } catch (err) {
    // 古い選択のエラーで、新しいツリーの操作に割り込まない。
    if (!current()) return "superseded";
    throw err;
  }
  recentStore.addFolder(path);
  void saveRecent();
  return "opened";
}

/** 指定パスをエクスプローラーのルートとして開く */
export async function openFolder(path: string): Promise<boolean> {
  if ((await loadFolder(path)) !== "opened") return false;
  if (!sessionRestorePromptStore.restoring) panels.show("explorer");
  return true;
}

/** ZIPを読み取り専用ドキュメントソースとしてExplorerへ開く */
export async function openArchive(path: string): Promise<boolean> {
  const version = workspaceStore.layoutVersion;
  if (!(await authorizeArchivePath(path))) return false;
  const opened = await withRegisteredArchive(
    path,
    () => tabStore.allTabs,
    async (source) => {
      const tree = await listSourceEntries(rootDocument(source), false);
      if (version !== workspaceStore.layoutVersion) return false;
      for (const tab of tabStore.allTabs) {
        if (tab.source?.id === source.id) tabStore.updateTab(tab.id, { source });
      }
      const previousSource = explorerStore.source;
      explorerStore.setRoot(path, tree, source);
      if (previousSource?.id !== source.id)
        await releaseArchive(previousSource, () => tabStore.allTabs);
      await ensureWatch({ path: source.nativePath, archive: source }, () => tabStore.allTabs).catch(
        () => {}
      );
      return true;
    }
  );
  if (!opened) return false;
  await syncDirWatches();
  if (!sessionRestorePromptStore.restoring) panels.show("explorer");
  sessionRestorePromptStore.hide();
  recentStore.addArchive(path);
  void saveRecent();
  return true;
}

export async function openArchiveDialog(): Promise<void> {
  const version = workspaceStore.layoutVersion;
  let selectedPath = "";
  try {
    const path = await invoke<string | null>("pick_zip_file");
    if (!path || version !== workspaceStore.layoutVersion) return;
    selectedPath = path;
    await openArchive(path);
  } catch (err) {
    alert(i18n.m.dialog.openArchiveFailed(selectedPath, err));
  }
}

/** フォルダ選択ダイアログを開き、選択されたフォルダをエクスプローラーのルートにする */
export async function openFolderDialog(): Promise<void> {
  const version = workspaceStore.layoutVersion;
  const restore = captureFocusReturn();
  const current = () =>
    version === workspaceStore.layoutVersion && !sessionRestorePromptStore.restoring;
  const pending = new AbortController();
  let selectedPath = "";
  let shouldRestore = true;
  try {
    const path = await invoke<string | null>("pick_folder");
    if (!path || !current()) return;
    selectedPath = path;
    watchExplorerFocus(pending);
    const result = await loadFolder(path);
    shouldRestore = result === "denied";
    if (result !== "opened" || !current() || explorerStore.rootPath !== path) return;
    // 明示的にフォルダを開いたら、前回セッションの復元プロンプトは閉じる
    sessionRestorePromptStore.hide();
    // 一時パネルは開くだけでフォーカスが移る。先に読者の次の操作を優先する。
    if (pending.signal.aborted || !canShowPanel()) return;
    pending.abort();
    if (panels.compact) restore?.();
    const previous = document.activeElement;
    panels.show("explorer");
    await tick();
    if (current() && explorerStore.rootPath === path) focusExplorerTree(previous);
  } catch (err) {
    alert(i18n.m.dialog.openFolderFailed(selectedPath, err));
  } finally {
    if (shouldRestore && current() && !pending.signal.aborted) restore?.();
    pending.abort();
  }
}
