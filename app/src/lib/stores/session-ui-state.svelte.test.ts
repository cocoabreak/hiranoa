import { describe, expect, it, vi } from "vitest";
import {
  createSessionUiStateStore,
  sanitizeScrollPositions,
  shouldRestoreScroll,
} from "./session-ui-state.svelte";

describe("sessionUiStateStore", () => {
  it("DPI 変更による端数だけの scroll で隠れるペインの位置を消さない", () => {
    const store = createSessionUiStateStore();
    const anchor = { digest: "a".repeat(64), tag: "P", block: 31, offset: 47, y: 7, blockY: -52 };
    store.restoreScrollPositions("a", { rendered: 3023.2 }, anchor);
    store.setScroll("a", "rendered", 3023.47);
    store.setScroll("a", "source", 30);
    expect(store.anchor("a")).toEqual(anchor);
    store.setScroll("a", "rendered", 3024);
    store.setScroll("a", "rendered", 3024.5);
    expect(store.anchor("a")).toBeUndefined();
    store.restoreScrollPositions("a", { rendered: 0.5 }, anchor);
    store.setScroll("a", "rendered", 0);
    expect(store.anchor("a")).toBeUndefined();
  });
  it("表示モードごとのスクロール位置を保持する", () => {
    const store = createSessionUiStateStore();
    store.setScroll("tab-a", "rendered", 120);
    store.setScroll("tab-a", "source", 45);

    expect(store.getScroll("tab-a", "rendered")).toBe(120);
    expect(store.snapshot("tab-a")).toEqual({ rendered: 120, source: 45 });
  });

  it("復元値から非有限数と負数を除外する", () => {
    expect(
      sanitizeScrollPositions({ rendered: 30, source: -1, safe: Number.POSITIVE_INFINITY })
    ).toEqual({ rendered: 30 });
  });

  it("復元した位置を新しいタブIDへ結び直せる", () => {
    const store = createSessionUiStateStore();
    store.restoreScrollPositions("new-tab-id", { rendered: 250, safe: 12 });

    expect(store.getScroll("new-tab-id", "rendered")).toBe(250);
    expect(store.getScroll("new-tab-id", "safe")).toBe(12);
  });

  it("タブ削除時に位置も破棄する", () => {
    const store = createSessionUiStateStore();
    store.setScroll("tab-a", "rendered", 10);
    store.deleteTab("tab-a");

    expect(store.snapshot("tab-a")).toEqual({});
  });

  it("連続スクロールの保存通知を操作停止後の1回にまとめる", () => {
    vi.useFakeTimers();
    try {
      const store = createSessionUiStateStore();
      store.setScroll("tab-a", "rendered", 10);
      store.setScroll("tab-a", "rendered", 20);
      store.setScroll("tab-a", "rendered", 30);
      expect(store.version).toBe(0);

      vi.advanceTimersByTime(199);
      expect(store.version).toBe(0);
      vi.advanceTimersByTime(1);
      expect(store.version).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("同じ表示キーでも復元値が後から設定された場合は再適用する", () => {
    expect(shouldRestoreScroll("tab-a:safe", "tab-a:safe", true)).toBe(true);
    expect(shouldRestoreScroll("tab-a:safe", "tab-a:safe", false)).toBe(false);
  });

  it("分割先の保存値を渡しても元のタブの数値復元は再実行しない", () => {
    const state = createSessionUiStateStore();
    state.restoreScrollPositions("left", { rendered: 104 });
    const version = state.restoreVersion("left");
    state.restoreScrollPositions("right", state.snapshot("left"));
    expect(state.restoreVersion("left")).toBe(version);
    expect(state.restoreVersion("right")).toBeGreaterThan(0);
    state.deleteTab("right");
    expect(state.restoreVersion("right")).toBe(0);
    state.clear();
    expect(state.restoreVersion("left")).toBe(0);
  });
});
