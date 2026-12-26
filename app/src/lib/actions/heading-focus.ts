import { tick } from "svelte";
import { focusReadingTarget, hasFocusTrap } from "./focus-trap";

export function isHeadingAvailable(root: HTMLElement, element: HTMLElement) {
  return (
    root.contains(element) &&
    !element.closest('[hidden], [inert], [aria-hidden="true" i]') &&
    element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false &&
    element.getBoundingClientRect().height > 0
  );
}

/** 現在の本文で、見出しを隠している折りたたみだけを開く。 */
export function revealHeading(root: HTMLElement, element: HTMLElement) {
  if (!root.contains(element) || element.closest('[hidden], [inert], [aria-hidden="true" i]'))
    return false;
  const closed: HTMLDetailsElement[] = [];
  for (let node = element.parentElement; node && node !== root; node = node.parentElement) {
    if (
      node instanceof HTMLDetailsElement &&
      !node.open &&
      !node.querySelector(":scope > summary")?.contains(element)
    )
      closed.push(node);
  }
  const groups = new Set(closed.map((el) => el.name).filter(Boolean));
  // name 付きの details を開くと同じグループの展開状態も変わる。
  const previous = groups.size
    ? [...root.querySelectorAll<HTMLDetailsElement>("details[open][name]")].filter((el) =>
        groups.has(el.name)
      )
    : [];
  for (const item of closed.reverse()) item.open = true;
  if (isHeadingAvailable(root, element)) return true;
  for (const item of closed) item.open = false;
  for (const item of previous) item.open = true;
  return false;
}

/** 履歴に残る移動でも、先に別の操作が入ったときはフォーカスを移さない。 */
export function headingFocus(
  root: HTMLElement,
  current: () => boolean,
  onArrival: (id: string) => void,
  onReminder?: (id: string | null) => void
) {
  let pending: AbortController | undefined;
  let arrived: HTMLElement | undefined;
  let reminder: AbortController | undefined;
  let arrivalY = 0;
  let announced = false;
  const lifetime = new AbortController();
  // パレットからの復帰先は残し、自動で移った見出しの聞き直しだけを解除する。
  function clearReminder() {
    reminder?.abort();
    reminder = undefined;
    if (announced) onReminder?.(null);
    announced = false;
  }
  function cancel() {
    clearReminder();
    pending?.abort();
    pending = undefined;
    arrived = undefined;
  }
  function request() {
    cancel();
    pending = new AbortController();
    for (const type of ["keydown", "pointerdown", "touchstart", "wheel", "focusin"])
      document.addEventListener(type, cancel, {
        capture: true,
        passive: true,
        signal: pending.signal,
      });
  }
  function confirm(element: HTMLElement) {
    const box = element.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    if (box.bottom <= frame.top || box.top >= frame.bottom) return;
    // スクロールの途中に IntersectionObserver が通知した見出しから、選んだ見出しへ戻す。
    arrived = element;
    onArrival(element.id);
    return element;
  }
  async function arrive(element: HTMLElement, drawer: boolean) {
    const job = pending;
    if (!job) {
      // 移動中にパレットを開いた場合も、入力欄からフォーカスを奪わず選択先を残す。
      arrived = element;
      return;
    }
    // ドロワーが閉じ、そのフォーカストラップが解除されるのを待つ。
    await tick();
    if (job.signal.aborted) return;
    cancel();
    if (!current() || hasFocusTrap() || !root.isConnected) return;
    if (!isHeadingAvailable(root, element)) {
      if (drawer) root.focus({ preventScroll: true });
      return;
    }
    if (!confirm(element)) return;
    focusReadingTarget(element, lifetime.signal);
    if (!onReminder || document.activeElement !== element) return;
    reminder = new AbortController();
    const { signal } = reminder;
    element.addEventListener("blur", clearReminder, { signal });
    // 即時補正にも遅れて scroll が届く。図の描画による 1 CSS px 未満の丸め差を許容する。
    arrivalY = element.getBoundingClientRect().top;
    root.addEventListener(
      "scroll",
      () => {
        if (Math.abs(element.getBoundingClientRect().top - arrivalY) >= 1) clearReminder();
      },
      { signal }
    );
  }
  return {
    arrived: () => arrived,
    realigned(element: HTMLElement) {
      if (reminder && arrived === element) arrivalY = element.getBoundingClientRect().top;
    },
    remind() {
      if (!reminder || announced || !arrived || document.activeElement !== arrived) return;
      announced = true;
      onReminder?.(arrived.id);
    },
    request,
    confirm,
    arrive,
    cancel,
    destroy() {
      cancel();
      lifetime.abort();
    },
  };
}
