export interface FocusTrapOptions {
  onEscape: () => void;
  restoreFocus?: () => boolean;
  panelDrawer?: boolean;
}

// 既に tabindex があるセルでも本文への移動中は表の位置を補正しない。
// ドロワーから復帰する場合も同じビューの寿命内だけ移動先を復元する。
const readingTargets = new WeakMap<HTMLElement, AbortSignal>();
export function isReadingTarget(element: HTMLElement) {
  return readingTargets.has(element);
}

export function focusReadingTarget(element: HTMLElement, lifetime: AbortSignal) {
  if (lifetime.aborted || readingTargets.has(element)) return;
  const temporary = !element.hasAttribute("tabindex");
  if (temporary) element.tabIndex = -1;
  readingTargets.set(element, lifetime);
  const release = () => {
    element.removeEventListener("blur", release);
    lifetime.removeEventListener("abort", release);
    readingTargets.delete(element);
    if (temporary && element.getAttribute("tabindex") === "-1") element.removeAttribute("tabindex");
  };
  element.addEventListener("blur", release);
  lifetime.addEventListener("abort", release, { once: true });
  if (document.activeElement !== element) element.focus({ preventScroll: true });
  if (document.activeElement !== element) release();
}

const activeTraps = new Map<
  HTMLElement,
  { readonly panelDrawer: boolean; dismissDrawer(): boolean }
>();

export function hasFocusTrap() {
  return activeTraps.size > 0;
}

/** 別のダイアログが開いている間は、一時パネルの初期フォーカスで割り込まない。 */
export function canShowPanel() {
  for (const trap of activeTraps.values()) {
    if (!trap.panelDrawer) return false;
  }
  return true;
}

/** 一時パネル内への移動は許し、他のダイアログの外には出ない。 */
export function allowsFocus(target: HTMLElement) {
  for (const node of activeTraps.keys()) {
    if (!node.contains(target)) return false;
  }
  return true;
}

/** 本文へ移るときだけ、一時パネルを起動元へ戻さずに閉じる。 */
export function leavePanelDrawer() {
  if (!activeTraps.size) return true;
  if (activeTraps.size !== 1) return false;
  return activeTraps.values().next().value?.dismissDrawer() ?? false;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusableElements(node: HTMLElement): HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) => !element.hidden && element.getAttribute("aria-hidden") !== "true"
  );
}

/** OS の選択画面でも、blur で tabindex を外した本文の読み始めに戻れるようにする。 */
export function captureFocusReturn() {
  const previous = document.activeElement;
  if (!(previous instanceof HTMLElement) || previous === document.body) return;
  const lifetime = readingTargets.get(previous);
  const readingRoot = lifetime && previous.closest("[data-reading-focus]");
  return (dialog?: HTMLElement) => {
    if (!previous.isConnected || lifetime?.aborted || (!dialog && !allowsFocus(previous))) return;
    if (document.activeElement !== document.body && !dialog?.contains(document.activeElement))
      return;
    if (lifetime) {
      focusReadingTarget(previous, lifetime);
      if (
        !lifetime.aborted &&
        document.activeElement === previous &&
        readingRoot?.contains(previous)
      )
        readingRoot.toggleAttribute("data-reading-focus", true);
    } else previous.focus({ preventScroll: true });
  };
}

export function focusTrap(node: HTMLElement, initial: FocusTrapOptions) {
  let options = initial;
  let returningToDocument = false;
  activeTraps.set(node, {
    get panelDrawer() {
      return !!options.panelDrawer;
    },
    dismissDrawer() {
      if (!options.panelDrawer) return false;
      returningToDocument = true;
      options.onEscape();
      return true;
    },
  });
  const restore = captureFocusReturn();

  queueMicrotask(() => {
    if (!node.isConnected || !activeTraps.has(node)) return;
    (getFocusableElements(node)[0] ?? node).focus();
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      options.onEscape();
      return;
    }
    if (event.key !== "Tab") return;

    const focusable = getFocusableElements(node);
    if (focusable.length === 0) {
      event.preventDefault();
      node.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    // 説明文や余白のクリックでダイアログ本体に移った場合も、背後に抜けない。
    if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  node.addEventListener("keydown", handleKeydown);
  return {
    update(next: FocusTrapOptions) {
      options = next;
    },
    destroy() {
      activeTraps.delete(node);
      node.removeEventListener("keydown", handleKeydown);
      if (!returningToDocument && options.restoreFocus?.() !== false) restore?.(node);
    },
  };
}
