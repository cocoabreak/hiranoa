import { tick } from "svelte";
import { readingPositionStore } from "$lib/stores/reading-position.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { acceptsDocumentFocus, canFocusDocument } from "./document-focus";
import { focusTrap, hasFocusTrap, isReadingTarget } from "./focus-trap";

// Windows の WebView2 で PageDown を 1 回押すと、表示領域の約 1/8 が重なって残る。
const PAGE_FRACTION = 7 / 8;

// 別操作でフォーカスの予約を取り消しても、初回の位置復元は続ける。
// 例として Shift → Tab の両方が届く間、仮位置 0 を保存しない。
const pending = new WeakMap<HTMLElement, { controller: AbortController; resume(): void }>();

export function waitingForSettingsPosition(root: HTMLElement) {
  return pending.has(root);
}

export function resumeSettingsFocus(root: HTMLElement) {
  const request = pending.get(root);
  if (!request) return;
  pending.delete(root);
  if (request.controller.signal.aborted) return;
  request.controller.abort();
  request.resume();
}

export function cancelSettingsFocus(root: HTMLElement) {
  pending.get(root)?.controller.abort();
  pending.delete(root);
}

function captureReadingOrigin() {
  const previous = document.activeElement;
  const pane = workspaceStore.activePaneId;
  const root = workspaceStore.root(pane);
  if (
    !(previous instanceof HTMLElement) ||
    !isReadingTarget(previous) ||
    !root?.contains(previous) ||
    !root.hasAttribute("data-reading-focus")
  )
    return;
  const view = readingPositionStore.active(pane);
  if (!view || view.mode !== "rendered") return;
  const { tabId, documentId, revision } = view;
  const block = view.blocks.identify(previous);

  return async () => {
    // 同じ操作で設定を閉じた場合も、DOM の破棄と通常の復帰を先に完了させる。
    await tick();
    const eligible = () =>
      document.activeElement === document.body &&
      !hasFocusTrap() &&
      canFocusDocument() &&
      workspaceStore.activePaneId === pane &&
      workspaceStore.root(pane) === root &&
      root.isConnected;
    if (!eligible()) return;

    let pageDown = false;
    const resume = () => {
      const next = readingPositionStore.active(pane);
      if (
        !eligible() ||
        !next?.presented ||
        next.tabId !== tabId ||
        next.documentId !== documentId ||
        next.revision !== revision ||
        next.mode !== "rendered"
      )
        return;
      next.documentFocus.resume(
        root.contains(previous) ? previous : block && next.blocks.find(block)
      );
      if (
        pageDown &&
        root.contains(document.activeElement) &&
        readingPositionStore.active(pane) === next
      ) {
        // 通常のページ送りと同様、遅れて届く位置補正で読み始めに引き戻さない。
        next.interrupt();
        root.scrollTop += Math.floor(root.clientHeight * PAGE_FRACTION);
      }
    };
    const current = readingPositionStore.active(pane);
    if (current?.presented) return resume();
    if (!current && root.getAttribute("aria-busy") !== "true") return;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    pending.set(root, { controller, resume });
    const options = { capture: true, signal: controller.signal };
    window.addEventListener(
      "keydown",
      (event) => {
        // 描画の完了前に本文の代わりに body が受けた最初の 1 回だけを引き継ぐ。
        if (
          event.key !== "PageDown" ||
          event.target !== document.body ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey ||
          !event.cancelable ||
          !acceptsDocumentFocus(event) ||
          !eligible()
        ) {
          cancel();
          return;
        }
        event.preventDefault();
        pageDown = true;
      },
      options
    );
    for (const type of ["pointerdown", "focusin", "wheel", "touchstart"])
      window.addEventListener(type, cancel, options);
    window.addEventListener("blur", cancel, { signal: controller.signal });
    const off = workspaceStore.onDeactivate((id) => {
      if (id === pane) cancel();
    });
    controller.signal.addEventListener("abort", off, { once: true });
  };
}

export function settingsFocusTrap(node: HTMLElement, onEscape: () => void, changed: () => boolean) {
  const restore = captureReadingOrigin();
  // 元の要素が残る行番号変更でも、画面外の起点は本文領域に戻す。
  const trap = focusTrap(node, { onEscape, restoreFocus: () => !restore || !changed() });
  return {
    destroy() {
      const active = document.activeElement;
      trap.destroy();
      if (changed() && (active === document.body || node.contains(active))) void restore?.();
    },
  };
}
