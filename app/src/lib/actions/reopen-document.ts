import { withRegisteredArchive } from "$lib/document-resources";
import { getRememberedDocument, nativePathsEqual } from "$lib/document-sources";
import { documentIdentity, type Candidate } from "$lib/stores/history.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { openMarkdownFile, openSourceMarkdown } from "./file-actions";
import { authorizeArchivePath } from "./security";
import type { OpenTarget } from "./workspace-actions";

function reason(error: unknown): string {
  if (error instanceof Error) return error.cause ? reason(error.cause) : error.message;
  return String(error);
}

// コマンドはエラーを文字列で返す。認可拒否・読込中断・未知のエラーでは訪問を残す。
function isMissingDocument(error: unknown) {
  const message = reason(error);
  return (
    message === "ZIP内のファイルが見つかりません" ||
    message === "ファイルを指定してください" ||
    /\(os error (?:2|3)\)$/.test(message)
  );
}

interface ReopenTarget extends OpenTarget {
  committed: boolean;
}

// 再オープン前は元の要求と照合する。タブの選択後は描画が先に確定することもある。
export async function reopenDocument(
  entry: Candidate["entry"],
  target: OpenTarget,
  current: () => boolean
) {
  const open: ReopenTarget = {
    committed: false,
    paneId: target.paneId,
    valid: () => target.valid() && (open.committed || current()),
    commit() {
      if (!this.valid()) return;
      const paneId = target.commit();
      open.committed = !!paneId;
      return paneId;
    },
  };
  if (!open.valid()) return false;
  try {
    return await loadDocument(entry.path, open);
  } catch (error) {
    if (!open.committed) return isMissingDocument(error) ? "missing" : false;
    // 選択後のファイル監視の失敗は文書の削除を意味しない。選択済みなら描画を続ける。
    if (!target.paneId || !target.valid()) return false;
    const tabs = tabStore.forPane(target.paneId);
    return tabs.tabs.some(
      (tab) => tab.id === tabs.activeTabId && documentIdentity(tab) === entry.documentId
    );
  }
}

async function loadDocument(path: string, target: ReopenTarget): Promise<boolean> {
  const entry = getRememberedDocument(path);
  if (!entry) return openMarkdownFile(path, target);
  const { source, document } = entry;
  try {
    return await openSourceMarkdown(document, source, undefined, target);
  } catch (error) {
    // 最後の参照を閉じると ZIP 索引だけが解放される。再登録の際は単体の許可を確認する。
    if (
      target.committed ||
      source.kind !== "zip" ||
      reason(error) !== "ドキュメントソースが見つかりません"
    )
      throw error;
    if (!target.valid() || !(await authorizeArchivePath(source.nativePath)) || !target.valid())
      return false;
    return withRegisteredArchive(
      source.nativePath,
      () => tabStore.allTabs,
      async (updated) => {
        if (!target.valid() || !nativePathsEqual(source.nativePath, updated.nativePath))
          return false;
        return openSourceMarkdown(
          { sourceId: updated.id, path: document.path },
          updated,
          undefined,
          target
        );
      }
    );
  }
}
