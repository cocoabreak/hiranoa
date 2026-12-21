import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/svelte";
import { flushSync, tick } from "svelte";
import { lightboxStore } from "$lib/stores/lightbox.svelte";
import { linkPreviewStore } from "$lib/stores/link-preview.svelte";
import { searchStore } from "$lib/stores/search.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { readingMessages } from "$lib/i18n/reading";
import { i18n } from "$lib/i18n/index.svelte";
import SearchBar from "./SearchBar.svelte";

beforeEach(() => {
  vi.useFakeTimers();
  i18n.setLocale("ja");
  searchStore.restoreSessionState({ open: true, query: "first" });
});
afterEach(() => {
  linkPreviewStore.close();
  vi.useRealTimers();
  searchStore.restoreSessionState(null);
});

describe("ページ内検索バー", () => {
  function pressFind(
    input: HTMLInputElement,
    options: ConstructorParameters<typeof KeyboardEvent>[1] = {}
  ) {
    const event = new KeyboardEvent("keydown", {
      key: "f",
      code: "KeyF",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("検索欄の Ctrl+F は WebView2 の検索を止め、現在の候補を保って検索語を選択する", async () => {
    render(SearchBar);
    const input = screen.getByRole<HTMLInputElement>("textbox");
    searchStore.setResult(3, null);
    await fireEvent.keyDown(input, { key: "Enter" });
    const version = searchStore.navVersion;
    input.setSelectionRange(2, 2);
    expect(pressFind(input)).toBe(true);
    expect(pressFind(input, { repeat: true })).toBe(true);
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    expect(searchStore.currentIndex).toBe(1);
    expect(searchStore.navVersion).toBe(version);
    expect(screen.getAllByRole("search")).toHaveLength(1);
  });

  it("Ctrl+F を再度押しても確定待ちの検索語を古い値に戻さない", async () => {
    render(SearchBar);
    const input = screen.getByRole<HTMLInputElement>("textbox");
    await fireEvent.input(input, { target: { value: "三角の木片" } });
    expect(pressFind(input)).toBe(true);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "三角の木片".length]);
    expect(searchStore.query).toBe("first");
    await vi.advanceTimersByTimeAsync(200);
    expect(searchStore.query).toBe("三角の木片");
  });

  it("変換中の Ctrl+F では文字の選択を変えず、別のキー操作を横取りしない", async () => {
    render(SearchBar);
    const input = screen.getByRole<HTMLInputElement>("textbox");
    input.setSelectionRange(1, 2);
    expect(pressFind(input, { ctrlKey: false })).toBe(false);
    expect(pressFind(input, { shiftKey: true })).toBe(false);
    expect(pressFind(input, { altKey: true })).toBe(false);
    expect(pressFind(input, { isComposing: true })).toBe(true);
    await fireEvent.compositionStart(input);
    expect(pressFind(input)).toBe(true);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2]);
  });

  it("F6 で未反映の検索語を残し、直後の Ctrl+F や遅延処理で現在地を動かさない", async () => {
    tabStore.addOrActivate({ id: "a", path: "a.md", title: "a.md" });
    try {
      render(SearchBar);
      const input = screen.getByRole("textbox");
      await fireEvent.input(input, { target: { value: "確定した語" } });
      await fireEvent.keyDown(input, { key: "F6" });
      expect(searchStore.query).toBe("確定した語");
      expect(searchStore.scrollOnChange).toBe(false);
      searchStore.openSearch();
      await vi.advanceTimersByTimeAsync(200);
      expect(input).toHaveValue("確定した語");
    } finally {
      workspaceStore.reset();
    }
  });

  it("変換中の F6 と Escape は検索語を確定せず、背後の操作にも渡さない", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    const shortcut = vi.fn();
    window.addEventListener("keydown", shortcut);
    try {
      await fireEvent.compositionStart(input);
      await fireEvent.input(input, { target: { value: "変換中" } });
      await fireEvent.keyDown(input, { key: "F6" });
      await fireEvent.keyDown(input, { key: "Escape" });
      expect(shortcut).not.toHaveBeenCalled();
      expect(searchStore.open).toBe(true);
      expect(searchStore.query).toBe("first");
      expect(input).toHaveValue("変換中");
    } finally {
      window.removeEventListener("keydown", shortcut);
    }
  });

  it("検索欄や一覧の Escape では先にリンクプレビューだけを閉じる", async () => {
    render(SearchBar);
    searchStore.setResult(1, null);
    searchStore.setResults(
      [{ line: 1, before: "", match: "first", after: "", markIndex: 0 }],
      false
    );
    flushSync();
    const row = screen.getByRole("button", { name: /first/ });
    row.scrollIntoView = vi.fn();
    for (const element of [screen.getByRole("textbox"), row]) {
      element.focus();
      linkPreviewStore.status = "ready";
      await fireEvent.keyDown(element, { key: "Escape" });
      expect(linkPreviewStore.visible).toBe(false);
      expect(element).toHaveFocus();
      expect(searchStore.open).toBe(true);
    }
    await fireEvent.keyDown(row, { key: "Escape" });
    expect(searchStore.open).toBe(false);
  });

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

  it("本文の一致と原文だけの行を区別し、選択した行だけに装飾と aria-current を付ける", async () => {
    render(SearchBar);
    const result = { before: "", after: "", match: "first" };
    searchStore.setResult(2, null);
    searchStore.setResults(
      [
        { ...result, line: 3, markIndex: 0 },
        { ...result, line: 4 },
        { ...result, line: 5, markIndex: 1 },
      ],
      false
    );
    flushSync();
    const rows = screen.getAllByRole("button", { name: /first/ });
    for (const row of rows) row.scrollIntoView = vi.fn();
    await tick();
    expect(rows).toHaveLength(3);
    function checkRow(index: number) {
      rows.forEach((row, i) => {
        expect(row.getAttribute("aria-current")).toBe(i === index ? "true" : null);
        const sign = row.querySelector('[aria-hidden="true"]');
        expect(sign?.textContent).toBe(i === index ? "▶" : "");
        expect(sign).not.toHaveAttribute("tabindex");
        expect(row).not.toHaveAccessibleName(/▶/);
      });
    }
    checkRow(0);
    await fireEvent.click(rows[1]);
    checkRow(1);
    expect(rows[1].scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    const input = screen.getByRole("textbox");
    input.focus();
    await fireEvent.keyDown(input, { key: "Enter" });
    checkRow(2);
    expect(input).toHaveFocus();
    await fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    checkRow(0);
    searchStore.setResult(0, null);
    searchStore.setResults([{ ...result, line: 4 }], false);
    await tick();
    expect(screen.getByRole("button", { name: /first/ })).not.toHaveAttribute("aria-current");
  });

  it("確定した一つの入力で1回だけ通知し、一覧開閉と自動の再走査は読み直さない", async () => {
    const { container } = render(SearchBar);
    const status = screen.getByRole("status");
    const input = screen.getByRole("textbox");
    expect(status).toHaveAttribute("aria-atomic", "true");
    expect(status).toHaveTextContent(/^$/);
    expect(container.querySelector("[aria-live]")).toBeNull();
    await fireEvent.input(input, { target: { value: "朝" } });
    await vi.advanceTimersByTimeAsync(160);
    searchStore.beginSearch();
    await vi.advanceTimersByTimeAsync(500);
    expect(status).toHaveTextContent(/^$/);
    searchStore.setResult(2, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(150);
    expect(status).toHaveTextContent("2件のうち、1件目");
    expect(screen.getByText("1/2")).toHaveAttribute("aria-hidden", "true");
    let changes = 0;
    const observer = new MutationObserver(() => changes++);
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await fireEvent.click(
      screen.getByRole("button", { name: readingMessages.ja.search.toggleResults })
    );
    await vi.advanceTimersByTimeAsync(160);
    expect(changes).toBe(0);
    observer.disconnect();
    await fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(160);
    expect(status).toHaveTextContent("2件のうち、2件目");
    await fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    await vi.advanceTimersByTimeAsync(160);
    expect(status).toHaveTextContent("2件のうち、1件目");
    searchStore.setResult(2, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(160);
    expect(status).toHaveTextContent(/^$/);
    expect(screen.getByText("2件のうち、1件目")).toBeInTheDocument();
    expect(input).toHaveFocus();
  });
  it("日本語の変換中と変換確定の Enter では検索・移動せず、確定後に0件を一度伝える", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    searchStore.setResult(2, null);
    await fireEvent.compositionStart(input);
    await fireEvent.input(input, { target: { value: "よ" } });
    await vi.advanceTimersByTimeAsync(400);
    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(searchStore.query).toBe("first");
    expect(searchStore.currentIndex).toBe(0);
    await fireEvent.compositionEnd(input);
    await fireEvent.input(input, { target: { value: "夜" } });
    await vi.advanceTimersByTimeAsync(160);
    expect(searchStore.query).toBe("夜");
    searchStore.setResult(0, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(180);
    expect(screen.getByRole("status")).toHaveTextContent(readingMessages.ja.search.none);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(input).toHaveFocus();
  });

  it("同じタブで原文から本文へ戻るときは入力待ちの検索語を保ち、再描画を通知しない", async () => {
    const { rerender } = render(SearchBar, { view: { id: "lake" }, loading: false });
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "^朝の光が水面" } });
    await rerender({ view: { id: "lake" }, loading: true });
    await vi.advanceTimersByTimeAsync(160);
    expect(input).toHaveValue("^朝の光が水面");
    expect(searchStore.query).toBe("^朝の光が水面");
    await rerender({ view: { id: "lake" }, loading: false });
    searchStore.setResult(2, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(160);
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
    expect(screen.getByText("1/2")).toBeInTheDocument();
    await fireEvent.input(input, { target: { value: "変更中" } });
    await rerender({ view: { id: "another" }, loading: false });
    await vi.advanceTimersByTimeAsync(160);
    expect(input).toHaveValue("^朝の光が水面");
    expect(searchStore.query).toBe("^朝の光が水面");
  });

  it("描画待ち中に確定した検索は同じ版の描画完了を待って一度通知する", async () => {
    const { rerender } = render(SearchBar, { view: { id: "lake" }, loading: true });
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "朝の記録" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(220);
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
    await rerender({ loading: false });
    searchStore.setResult(2, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(150);
    expect(screen.getByRole("status")).toHaveTextContent("2件のうち、1件目");
  });

  it("入力待ちに拡大を開いても検索語を保ち、背後の移動と遅れた通知は取り消す", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "水門" } });
    const root = document.createElement("main");
    const button = document.createElement("button");
    lightboxStore.show({ type: "image", src: "book.png", alt: "本" }, root, button);
    try {
      await vi.advanceTimersByTimeAsync(160);
      expect(searchStore.query).toBe("水門");
      expect(searchStore.scrollOnChange).toBe(false);
      searchStore.setResult(2, null);
      searchStore.setResults([], false);
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      lightboxStore.closeFrom(root);
    }
    await vi.advanceTimersByTimeAsync(160);
    expect(input).toHaveValue("水門");
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
  });

  it("最初の通知前に結果を移動しても、未通知の失敗理由を最新位置と一緒に一度だけ伝える", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "朝" } });
    await vi.advanceTimersByTimeAsync(160);
    searchStore.setResult(3, null, false, "timeout");
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(40);
    await fireEvent.keyDown(input, { key: "Enter" });
    await fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(140);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("本文は3件のうち、3件目。原文の検索が時間切れになりました");
    await fireEvent.keyDown(input, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(140);
    expect(status.textContent).toBe("本文は3件のうち、1件目");
  });

  it("元の表示や操作対象を離れた後は保留中の検索結果を通知しない", async () => {
    const { rerender } = render(SearchBar, { view: { id: "first" } });
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "次" } });
    await vi.advanceTimersByTimeAsync(160);
    await rerender({ view: { id: "second" } });
    searchStore.setResult(1, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(160);
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
    await fireEvent.keyDown(input, { key: "Enter" });
    searchStore.closeSearch();
    await vi.advanceTimersByTimeAsync(160);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("入力待ちの間に検索欄の外へフォーカスが移ったときは、閉じたダイアログから戻っても通知しない", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    const other = document.createElement("button");
    document.body.append(other);
    await fireEvent.input(input, { target: { value: "別の語" } });
    other.focus();
    input.focus();
    other.remove();
    await vi.advanceTimersByTimeAsync(160);
    expect(searchStore.query).toBe("別の語");
    searchStore.setResult(0, null);
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(150);
    expect(screen.getByRole("status")).toHaveTextContent(/^$/);
    expect(screen.getByText(readingMessages.ja.search.none)).toBeInTheDocument();
  });

  it("連続操作は最後の位置を通知し、原文側のエラーは再通知せず参照可能にする", async () => {
    render(SearchBar);
    const input = screen.getByRole("textbox");
    const status = screen.getByRole("status");
    const error = readingMessages.ja.search.partialError(false, "timeout");
    await fireEvent.input(input, { target: { value: "朝" } });
    await vi.advanceTimersByTimeAsync(160);
    searchStore.setResult(3, null, false, "timeout");
    searchStore.setResults([], false);
    await vi.advanceTimersByTimeAsync(150);
    expect(status).toHaveTextContent(error);
    for (let i = 0; i < 2; i++) {
      await fireEvent.keyDown(input, { key: "Enter" });
      await vi.advanceTimersByTimeAsync(70);
      expect(status).toHaveTextContent(/^$/);
    }
    await vi.advanceTimersByTimeAsync(60);
    expect(status).toHaveTextContent("本文は3件のうち、3件目");
    expect(status).not.toHaveTextContent(error);
    expect(screen.getByText(error)).not.toHaveAttribute("aria-hidden", "true");
  });

  it("最初の1件が描画上限を超えたときも理由を通知する", async () => {
    render(SearchBar);
    await fireEvent.input(screen.getByRole("textbox"), { target: { value: "断片" } });
    await vi.advanceTimersByTimeAsync(160);
    searchStore.setResult(0, null, true);
    searchStore.setResults([], true, true);
    await vi.advanceTimersByTimeAsync(160);
    expect(screen.getByRole("status")).toHaveTextContent(
      readingMessages.ja.search.highlightLimited
    );
    searchStore.closeSearch();
    expect(searchStore.fragmentLimited).toBe(false);
  });
});
