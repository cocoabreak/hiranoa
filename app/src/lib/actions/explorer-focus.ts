import { allowsFocus } from "./focus-trap";

// 通常のサイドバーと一時パネルのうち、現在表示しているツリーだけを対象にする。
let tree: HTMLElement | undefined;

/** 待機中の Ctrl+B など、フォーカスが変わらない操作も優先する。 */
export function watchExplorerFocus(pending: AbortController) {
  const cancel = () => pending.abort();
  for (const type of ["keydown", "pointerdown", "touchstart", "wheel", "focusin"])
    document.addEventListener(type, cancel, {
      capture: true,
      passive: true,
      signal: pending.signal,
    });
}

export function registerExplorerTree(node: HTMLElement) {
  tree = node;
  return {
    destroy() {
      if (tree === node) tree = undefined;
    },
  };
}

export function focusExplorerTree(previous: Element | null) {
  if (!tree?.isConnected || !allowsFocus(tree)) return;
  // 選択後の読み込み中に別の操作へ移った場合はそちらを優先する。
  // 新たに開いた一時パネルだけは初期フォーカスをツリーに引き継ぐ。
  const active = document.activeElement;
  if (active !== previous && active !== document.body) {
    const drawer = tree.closest('[role="dialog"]');
    if (!drawer?.contains(active) || drawer.contains(previous)) return;
  }
  tree.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus();
}
