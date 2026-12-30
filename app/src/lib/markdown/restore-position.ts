import type { Placement } from "./reading-position";

export const POSITION_TOLERANCE = 2;
export const SETTLE_LIMIT_MS = 2000;
// plugins/mermaid/post.ts の IntersectionObserver の先読み範囲。
export const DIAGRAM_MARGIN = 300;

interface RestoreOptions {
  root: HTMLElement;
  reflow?: boolean;
  media(): Iterable<HTMLElement>;
  current(): boolean;
  locate(): Placement | undefined;
  confirmed(): void;
  finish(provisional: boolean): void;
  images?: Promise<unknown>;
}

// 復元中に限り、座標を変え得る図と画像を監視する。通常のスクロールでは監視しない。
export function restorePosition({
  root,
  reflow,
  media: getMedia,
  current,
  locate,
  confirmed,
  finish,
  images,
}: RestoreOptions) {
  let disposed = false;
  let applied = false;
  let provisional = false;
  let stable = 0;
  let frame = 0;
  let imagesPending = !!images;
  let media: HTMLElement[] | undefined;
  let sizes: ResizeObserver | undefined;
  let changes: MutationObserver | undefined;
  const timeout = setTimeout(end, SETTLE_LIMIT_MS);

  function cancel() {
    disposed = true;
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    sizes?.disconnect();
    changes?.disconnect();
    root.removeEventListener("load", changed, true);
    root.removeEventListener("error", changed, true);
  }
  function end() {
    cancel();
    finish(provisional);
  }
  function changed() {
    if (disposed) return;
    stable = 0;
    schedule();
  }
  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(step);
  }
  function waiting() {
    if (!media) {
      const viewport = root.getBoundingClientRect();
      media = [...getMedia()].filter((node) => {
        const r = node.getBoundingClientRect();
        // 画面外でまだ読み込みを開始していない別の図は待たない。
        return (
          r.top <= viewport.bottom &&
          (!node.classList.contains("mermaid-pending") || r.bottom >= viewport.top - DIAGRAM_MARGIN)
        );
      });
      if (!media.length) return false;
      sizes = new ResizeObserver(changed);
      changes = new MutationObserver(changed);
      for (const node of media) {
        sizes.observe(node);
        changes.observe(node, { attributes: true, attributeFilter: ["src", "class"] });
      }
      root.addEventListener("load", changed, true);
      root.addEventListener("error", changed, true);
      images?.then(() => {
        imagesPending = false;
        changed();
      });
    }
    return media.some(
      (node) =>
        root.contains(node) &&
        (node instanceof HTMLImageElement
          ? imagesPending || !node.complete
          : node.matches(".mermaid-pending,.mermaid-processing"))
    );
  }

  function step() {
    frame = 0;
    if (!current() || !root.clientWidth || !root.clientHeight) return end();
    const placement = locate();
    if (!placement || !Number.isFinite(placement.top)) return end();
    const top = Math.max(0, Math.min(root.scrollHeight - root.clientHeight, placement.top));
    if (
      Math.abs(root.scrollTop - top) > 0.5 &&
      (!stable || Math.abs(root.scrollTop - top) > POSITION_TOLERANCE)
    ) {
      root.scrollTop = top;
      stable = 0;
    }
    const pending = waiting();
    provisional = !!placement.provisional;
    if (provisional) {
      // 失敗・ブロックが確定した図は、期限を待たずに再試行を受け付ける。
      if (!pending) end();
      return;
    }
    // 表示中の本文は DOM が確定済み。幅の補正後に新たなスクロールが
    // 入り得るため、遅れて高さが変わる対象がなければ次のフレームを占有しない。
    if (++stable < 2 && (!reflow || pending)) return schedule();
    if (!applied) {
      applied = true;
      confirmed();
    }
    if (!pending) end();
  }

  schedule();
  return {
    cancel,
    refresh: changed,
    flush() {
      if (disposed || !frame) return;
      cancelAnimationFrame(frame);
      step();
    },
  };
}
