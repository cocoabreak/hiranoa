import { tick } from "svelte";
import { readingPositionStore } from "$lib/stores/reading-position.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { canFocusDocument } from "./document-focus";
import { focusTrap, hasFocusTrap, isReadingTarget } from "./focus-trap";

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
      next.documentFocus.resume(block && next.blocks.find(block));
    };
    const current = readingPositionStore.active(pane);
    if (current?.presented) return resume();
    if (!current && root.getAttribute("aria-busy") !== "true") return;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    pending.set(root, { controller, resume });
    const options = { capture: true, signal: controller.signal };
    for (const type of ["keydown", "pointerdown", "focusin", "wheel", "touchstart"])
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
  const trap = focusTrap(node, { onEscape });
  return {
    destroy() {
      const active = document.activeElement;
      trap.destroy();
      if (changed() && (active === document.body || node.contains(active))) void restore?.();
    },
  };
}
