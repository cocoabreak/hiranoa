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

const activeTraps = new Map<HTMLElement, { dismissDrawer(): boolean }>();

export function hasFocusTrap() {
  return activeTraps.size > 0;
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

export function focusTrap(node: HTMLElement, initial: FocusTrapOptions) {
  let options = initial;
  let returningToDocument = false;
  activeTraps.set(node, {
    dismissDrawer() {
      if (!options.panelDrawer) return false;
      returningToDocument = true;
      options.onEscape();
      return true;
    },
  });
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const previousLifetime = previousFocus && readingTargets.get(previousFocus);
  const previousReadingRoot = previousLifetime && previousFocus?.closest("[data-reading-focus]");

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
    if (event.shiftKey && document.activeElement === first) {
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
      // A different trigger can take focus while replacing one drawer with another.
      if (
        !returningToDocument &&
        options.restoreFocus?.() !== false &&
        previousFocus?.isConnected &&
        (node.contains(document.activeElement) || document.activeElement === document.body)
      ) {
        if (previousLifetime) {
          focusReadingTarget(previousFocus, previousLifetime);
          if (
            !previousLifetime.aborted &&
            document.activeElement === previousFocus &&
            previousReadingRoot?.contains(previousFocus)
          )
            previousReadingRoot.toggleAttribute("data-reading-focus", true);
        } else previousFocus.focus({ preventScroll: true });
      }
    },
  };
}
