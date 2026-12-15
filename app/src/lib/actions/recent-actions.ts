import { openArchive, openFolder } from "./dialog-actions";
import { openMarkdownFile } from "./file-actions";
import { authorizePath } from "./security";
import { captureOpenTarget } from "./workspace-actions";
import { i18n } from "$lib/i18n/index.svelte";
import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
import { recentStore } from "$lib/stores/recent.svelte";
import { saveRecent } from "$lib/recent-store";

export type RecentGroup = "files" | "folders" | "archives";

export async function openRecent(group: RecentGroup, path: string) {
  if (sessionRestorePromptStore.restoring) return false;
  try {
    if (group === "archives") return await openArchive(path);
    if (group === "folders") {
      if (!(await openFolder(path))) return false;
    } else {
      const target = captureOpenTarget();
      // 履歴のパスも、開くたびに既存の許可処理を通す。
      if (!(await authorizePath(path)) || !target.valid()) return false;
      if (!(await openMarkdownFile(path, target))) return false;
    }
    sessionRestorePromptStore.hide();
    return true;
  } catch (error) {
    const dialog = i18n.m.dialog;
    const message = {
      files: dialog.openFileFailed,
      folders: dialog.openFolderFailed,
      archives: dialog.openArchiveFailed,
    };
    alert(message[group](path, error));
    return false;
  }
}

export function removeRecent(group: RecentGroup, path: string) {
  const remove = {
    files: recentStore.removeFile,
    folders: recentStore.removeFolder,
    archives: recentStore.removeArchive,
  };
  remove[group](path);
  void saveRecent();
}
