import { describe, expect, it, vi } from "vitest";
import { createReadingPositionStore, type ReadingView } from "./reading-position.svelte";
import { contentStore } from "./content.svelte";
import { createHistoryStore } from "./history.svelte";

const origin = { top: 345, heading: "origin" };
const current = { top: 61, heading: "current" };
const button = document.createElement("h2");
function createView(tabId: string, overrides: Partial<ReadingView> = {}): ReadingView {
  return {
    tabId,
    documentId: "notes",
    revision: 1,
    mode: "rendered",
    current: () => true,
    documentFocus: { remember: vi.fn(), preferred: vi.fn(), focus: vi.fn(), resume: vi.fn() },
    blocks: { identify: vi.fn(), find: vi.fn() },
    presented: true,
    startSearch: vi.fn(),
    scrollToMatch: vi.fn(),
    stopSearchMove: vi.fn(),
    trackAnchor: vi.fn(),
    retainSearchBlock: vi.fn(),
    finishSearch: vi.fn(),
    navigate: vi.fn(() => true),
    leave: vi.fn(),
    capture: () => current,
    jump: vi.fn(() => true),
    restore: vi.fn(),
    reflow: vi.fn(),
    interrupt: vi.fn(),
    ...overrides,
  };
}

describe("閲覧ビューと分割の一時位置", () => {
  it("分割先では最初の描画だけに引き渡し、ビューの操作はペイン別に行う", () => {
    const store = createReadingPositionStore();
    const left = createView("tab1"),
      right = createView("tab2");
    store.attach("left", left);
    store.jump("left", button);
    expect(left.jump).toHaveBeenCalledWith(button, false);
    store.jump("left", button, true);
    expect(left.jump).toHaveBeenLastCalledWith(button, true);
    store.queue("right", "tab2", store.preserve("left"));
    expect(left.leave).toHaveBeenCalledOnce();
    expect(left.restore).toHaveBeenCalledWith(current);
    expect(store.attach("right", right)).toEqual(current);
    expect(store.attach("right", right)).toBeUndefined();
    store.interrupt("right");
    expect(left.interrupt).not.toHaveBeenCalled();
    expect(right.interrupt).toHaveBeenCalledOnce();
  });

  it("別モード・別文書・別の版に分割前の一時位置を渡さない", () => {
    const store = createReadingPositionStore();
    const view = createView("a");
    store.attach("left", view);
    for (const changed of [
      createView("b", { mode: "source" }),
      createView("b", { mode: "safe" }),
      createView("b", { documentId: "other" }),
      createView("b", { revision: 2 }),
    ]) {
      store.queue("right", "b", store.preserve("left"));
      expect(store.attach("right", changed)).toBeUndefined();
    }
  });

  it("古いビューの破棄は新しい本文に作用しない", () => {
    const store = createReadingPositionStore();
    const first = createView("a"),
      next = createView("a");
    store.attach("pane", first);
    store.attach("pane", next);
    store.detach("pane", first);
    store.jump("pane", button);
    expect(first.jump).not.toHaveBeenCalled();
    expect(next.jump).toHaveBeenCalledOnce();
    store.detach("pane", next);
    expect(store.active("pane")).toBeUndefined();
  });

  it("版が変わったときだけ同じタブ・モードの位置を再照合し、不一致を飛ばす", () => {
    const history = createHistoryStore();
    const a = { id: "a", path: "note", title: "note" };
    const matches = vi
      .fn()
      .mockReturnValue({ position: origin, revision: 2, heading: "新しい見出し" });
    history.record(a);
    history.jump(
      a,
      { revision: 1, position: origin, heading: "以前の見出し" },
      { revision: 1, position: current }
    );
    history.validate(a, 1, matches);
    history.validate({ ...a, id: "other" }, 2, matches);
    history.validate({ ...a, viewMode: "source" }, 2, matches);
    expect(matches).not.toHaveBeenCalled();
    history.validate(a, 2, matches);
    expect(history.peek(-1, [a])?.location?.revision).toBe(2);
    expect(history.peek(-1, [a])?.location?.heading).toBe("新しい見出し");
    matches.mockReturnValue(undefined);
    history.validate(a, 3, matches);
    expect(history.peek(-1, [a])).toBeUndefined();
  });

  it.each(["select", "dispose", "clear", "forget"] as const)(
    "描画待ちの複製後に %s した場合は古い位置を使わない",
    (operation) => {
      const store = createReadingPositionStore();
      store.attach("left", createView("a"));
      store.queue("right", "b", store.preserve("left"));
      if (operation === "select") store.select("right", "other");
      else if (operation === "dispose") store.dispose("right");
      else if (operation === "forget") store.forget("b");
      else store.clear();
      expect(store.attach("right", createView("b"))).toBeUndefined();
    }
  );

  it("内容を変更しない再読込では版を維持し、キャッシュ解放で破棄する", () => {
    const data = { raw: "### Section", safeOutline: [], safeOutlineTruncated: false };
    contentStore.set("note", data);
    const first = contentStore.revision("note");
    contentStore.set("note", { ...data });
    expect(contentStore.revision("note")).toBe(first);
    contentStore.set("note", { ...data, raw: "# Update" });
    expect(contentStore.revision("note")).not.toBe(first);
    contentStore.delete("note");
    expect(contentStore.revision("note")).toBe(0);
  });
});
