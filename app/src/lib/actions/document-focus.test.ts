import { afterEach, describe, expect, it } from "vitest";
import { pickerStore } from "$lib/stores/picker.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { uiStore } from "$lib/stores/ui.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { acceptsDocumentFocus, canFocusDocument } from "./document-focus";

afterEach(() => {
  pickerStore.close();
  uiStore.closeSettings();
  workspaceStore.reset();
});

function accepts(
  element: HTMLElement,
  options: ConstructorParameters<typeof KeyboardEvent>[1] = {},
  handled = false
) {
  const event = new KeyboardEvent("keydown", { key: "F6", cancelable: true, ...options });
  if (handled) event.preventDefault();
  element.dispatchEvent(event);
  return acceptsDocumentFocus(event);
}

describe("本文にフォーカスを移すコマンド", () => {
  it("表示タブがないペインと設定の表示中は無効。パレット内からキーで背後へ移動しない", () => {
    expect(canFocusDocument()).toBe(false);
    tabStore.addOrActivate({ id: "a", path: "a.md", title: "a.md" });
    expect(canFocusDocument()).toBe(true);
    const other = workspaceStore.addPane()!;
    const first = workspaceStore.activePaneId;
    workspaceStore.activate(other);
    expect(canFocusDocument()).toBe(false);
    workspaceStore.activate(first);
    pickerStore.openCommandPalette();
    expect(canFocusDocument()).toBe(true);
    expect(accepts(document.createElement("button"))).toBe(false);
    pickerStore.close();
    uiStore.openSettings();
    expect(canFocusDocument()).toBe(false);
  });

  it("検索の入力欄だけを例外にし、変換中・処理済み・修飾キー付きの入力は奪わない", () => {
    tabStore.addOrActivate({ id: "a", path: "a.md", title: "a.md" });
    expect(accepts(document.createElement("button"))).toBe(true);
    expect(accepts(document.createElement("textarea"))).toBe(false);
    expect(accepts(document.createElement("select"))).toBe(false);
    const field = document.createElement("input");
    expect(accepts(field)).toBe(false);
    field.setAttribute("data-document-search", "");
    expect(accepts(field)).toBe(true);
    expect(accepts(field, { isComposing: true })).toBe(false);
    expect(accepts(field, { metaKey: true })).toBe(false);
    expect(accepts(field, {}, true)).toBe(false);
  });
});
