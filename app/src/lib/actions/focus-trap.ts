export interface FocusTrapOptions {
  onEscape: () => void;
}

const activeTraps = new Set<HTMLElement>();

export function hasFocusTrap() {
  return activeTraps.size > 0;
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
  activeTraps.add(node);
  let options = initial;
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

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
        previousFocus?.isConnected &&
        (node.contains(document.activeElement) || document.activeElement === document.body)
      )
        // 本文で開いた目次やパレットを閉じる際、選択した移動先を上書きしない。
        previousFocus.focus({ preventScroll: true });
    },
  };
}
