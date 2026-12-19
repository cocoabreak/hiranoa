import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restorePosition, SETTLE_LIMIT_MS } from "./restore-position";

let notify: () => void;
const disconnect = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function setup(media = false, images?: Promise<unknown>) {
  const root = document.createElement("main");
  if (media) root.innerHTML = '<div class="viewer-plugin--mermaid mermaid-processing"></div>';
  if (images) root.append(document.createElement("img"));
  Object.defineProperties(root, {
    clientWidth: { value: 500 },
    clientHeight: { value: 150 },
    scrollHeight: { value: 1150 },
  });
  const active = { top: 420, provisional: false };
  const options = {
    root,
    media: () => root.querySelectorAll<HTMLElement>("img, .viewer-plugin--mermaid"),
    images,
    current: vi.fn(() => true),
    locate: vi.fn(() => active),
    confirmed: vi.fn(),
    finish: vi.fn(),
  };
  return { active, ...restorePosition(options), ...options };
}
describe("復元中の遅延描画", () => {
  it("ローカル画像の取得中は src がなくても待ち、数値復元に画像の高さを加算しない", async () => {
    let loaded!: () => void;
    const r = setup(
      false,
      new Promise<void>((resolve) => {
        loaded = resolve;
      })
    );
    vi.advanceTimersByTime(100);
    expect(r.finish).not.toHaveBeenCalled();
    const img = r.root.querySelector("img")!;
    let decoded = false;
    Object.defineProperty(img, "complete", { get: () => decoded });
    loaded();
    await vi.advanceTimersByTimeAsync(80);
    expect(r.finish).not.toHaveBeenCalled();
    r.root.scrollTop += 98;
    decoded = true;
    img.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(100);
    expect(r.root.scrollTop).toBe(420);
    expect(r.finish).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("図の描画エラー時は仮移動で監視を終え、戻り先を消費しない", () => {
    const r = setup(true);
    r.active.provisional = true;
    vi.advanceTimersByTime(70);
    r.root.firstElementChild!.classList.replace("mermaid-processing", "mermaid-error-container");
    notify();
    vi.advanceTimersByTime(70);
    expect(r.confirmed).not.toHaveBeenCalled();
    expect(r.finish).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("未描画の枠へ移動し、寸法を確定したときだけ戻り先を消費する", () => {
    const r = setup(true);
    r.active.provisional = true;
    vi.advanceTimersByTime(100);
    expect(r.root.scrollTop).toBe(420);
    expect(r.confirmed).not.toHaveBeenCalled();
    r.active.provisional = false;
    r.active.top = 485;
    r.root.firstElementChild!.classList.remove("mermaid-processing");
    notify();
    vi.advanceTimersByTime(90);
    expect(r.root.scrollTop).toBe(485);
    expect(r.confirmed).toHaveBeenCalledOnce();
    expect(r.finish).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });
  it.each(["timeout", "interrupt", "replace"] as const)(
    "%s 以降は遅れて届いた変更を無視する",
    (reason) => {
      const r = setup(true);
      r.active.provisional = true;
      vi.advanceTimersByTime(80);
      if (reason === "interrupt") r.cancel();
      if (reason === "replace") r.current.mockReturnValue(false);
      if (reason === "timeout") vi.advanceTimersByTime(SETTLE_LIMIT_MS);
      r.root.scrollTop = 130;
      r.active.provisional = false;
      notify();
      vi.advanceTimersByTime(100);
      expect(r.root.scrollTop).toBe(130);
      expect(r.confirmed).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    }
  );
  it("上方の図が変化したときは再補正してもフォーカスを戻す通知は繰り返さない", () => {
    const r = setup(true);
    vi.advanceTimersByTime(80);
    expect(r.confirmed).toHaveBeenCalledOnce();
    r.active.top = 860;
    notify();
    vi.advanceTimersByTime(90);
    expect(r.root.scrollTop).toBe(860);
    vi.advanceTimersByTime(SETTLE_LIMIT_MS);
    expect(r.confirmed).toHaveBeenCalledOnce();
    expect(r.finish).toHaveBeenCalledOnce();
  });
  it.each([
    [-100, 0],
    [1400, 1000],
  ])("限界位置に収め、待ち時間を固定しない (%i)", (top, expected) => {
    const r = setup();
    r.active.top = top;
    vi.advanceTimersByTime(60);
    expect(r.root.scrollTop).toBe(expected);
    expect(r.finish).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
