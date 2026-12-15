import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import SearchBar from "./SearchBar.svelte";

beforeEach(() => {
  vi.useFakeTimers();
  i18n.setLocale("ja");
  searchStore.restoreSessionState({ open: true, query: "first" });
});
afterEach(() => {
  vi.useRealTimers();
  searchStore.restoreSessionState(null);
});

describe("ページ内検索バー", () => {
  it("入力が保留中でも全文検索から移動したら新しい語を表示する", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "pending" } });
    expect(input).toHaveValue("pending");
    expect(searchStore.query).toBe("first");
    searchStore.openSearch();
    searchStore.setTargetLine(9);
    searchStore.setQuery("second");
    await tick();
    expect(input).toHaveFocus();
    expect(input).toHaveValue("second");
    await vi.advanceTimersByTimeAsync(200);
    expect(searchStore.query).toBe("second");
    expect(searchStore.targetLine).toBe(9);
  });

  it("通常入力を遅延反映し、閉じた後の予約入力は破棄する", async () => {
    const { unmount } = render(SearchBar);
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "second" } });
    await vi.advanceTimersByTimeAsync(200);
    expect(searchStore.query).toBe("second");
    await fireEvent.input(input, { target: { value: "pending" } });
    unmount();
    await vi.advanceTimersByTimeAsync(200);
    expect(searchStore.query).toBe("second");
  });

  it("最初の1件が描画上限を超えたときも理由を通知する", async () => {
    render(SearchBar);
    searchStore.setResults([], true, true);
    await tick();
    expect(screen.getByRole("status")).toHaveTextContent(i18n.m.search.highlightLimited);
    searchStore.closeSearch();
    expect(searchStore.fragmentLimited).toBe(false);
  });
});
