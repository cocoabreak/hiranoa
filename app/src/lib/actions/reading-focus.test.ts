import { afterEach, describe, expect, it, vi } from "vitest";
import { readingFocus } from "./reading-focus";
import { focusTrap } from "./focus-trap";

function setup() {
  const root = document.createElement("main");
  root.tabIndex = -1;
  root.innerHTML = "<h2>上部</h2><p>検索<em><mark>結果</mark></em></p><a href='#'>続き</a>";
  document.body.append(root);
  Object.defineProperties(root, { clientWidth: { value: 300 }, clientHeight: { value: 150 } });
  const heading = root.querySelector("h2")!;
  const paragraph = root.querySelector("p")!;
  const mark = root.querySelector("mark")!;
  const where = (node: HTMLElement, y: number, height: number) => {
    const rect = new DOMRect(10, y, 300, height);
    node.getBoundingClientRect = () => rect;
    node.getClientRects = () => Object.assign([rect], { item: () => rect });
  };
  where(root, 10, 150);
  where(heading, 18, 30);
  where(paragraph, 60, 200);
  where(mark, 70, 18);
  const lifetime = new AbortController();
  const first = vi.fn<() => HTMLElement | undefined>(() => heading);
  const current = vi.fn(() => true);
  const focus = readingFocus(root, current, first, lifetime.signal);
  focus.remember(() => mark);
  return { root, heading, paragraph, mark, where, current, first, focus, lifetime };
}

afterEach(() => document.body.replaceChildren());

describe("現在の閲覧箇所へのフォーカス", () => {
  it("検索の目印を取り除いた後も段落に移り、次の移動で一時的な属性を解除する", () => {
    const { root, paragraph, mark, focus, first } = setup();
    const target = focus.preferred();
    mark.replaceWith(...mark.childNodes);
    const spy = vi.spyOn(paragraph, "focus");
    focus.focus({ block: target });
    expect(spy).toHaveBeenCalledWith({ preventScroll: true });
    expect(paragraph).toHaveFocus();
    expect(paragraph).toHaveAttribute("tabindex", "-1");
    expect(root).toHaveAttribute("data-reading-focus");
    expect(first).not.toHaveBeenCalled();
    const link = root.querySelector("a")!;
    link.getBoundingClientRect = () => new DOMRect(10, 110, 30, 20);
    link.focus();
    focus.focus();
    expect(link).toHaveFocus();
    expect(paragraph).not.toHaveAttribute("tabindex");
    expect(root).not.toHaveAttribute("data-reading-focus");
  });

  it("段落の一部が表示中でも一致箇所が画面外なら、表示上部へ移る", () => {
    const { mark, where, focus, heading, lifetime, root } = setup();
    where(mark, 170, 20);
    focus.focus();
    expect(heading).toHaveFocus();
    lifetime.abort();
    expect(heading).not.toHaveAttribute("tabindex");
    expect(root).not.toHaveAttribute("data-reading-focus");
  });

  it("横長のコードで本文の余白に隠れた一致には移らず、一部が見えればコードを選ぶ", () => {
    const { paragraph, mark, heading, focus } = setup();
    const pre = document.createElement("pre");
    pre.className = "shiki";
    paragraph.replaceWith(pre);
    pre.append(mark);
    pre.getBoundingClientRect = () => new DOMRect(40, 50, 200, 80);
    let rect = new DOMRect(242, 60, 15, 18);
    mark.getClientRects = () => Object.assign([rect], { item: () => rect });
    focus.focus();
    expect(heading).toHaveFocus();
    rect = new DOMRect(238, 60, 15, 18);
    expect(focus.preferred()).toBe(pre);
  });

  it("引用の範囲を再取得し、消失や画面外の引用は使わない", () => {
    const { mark, paragraph, heading, focus, where } = setup();
    const range = document.createRange();
    range.selectNodeContents(mark.firstChild!);
    range.getClientRects = () => mark.getClientRects();
    let quote: Range | undefined;
    focus.remember(() => quote);
    expect(focus.preferred()).toBeUndefined();
    quote = range;
    expect(focus.preferred()).toBe(paragraph);
    where(mark, -40, 20);
    focus.focus();
    expect(heading).toHaveFocus();
  });

  it("非表示の候補や未解決の表示上部には移らず、本文領域の tabindex は維持する", () => {
    const { mark, first, focus, root, lifetime } = setup();
    mark.parentElement!.setAttribute("aria-hidden", "true");
    first.mockReturnValue(undefined);
    focus.focus();
    expect(root).toHaveFocus();
    lifetime.abort();
    expect(root).toHaveAttribute("tabindex", "-1");
  });

  it("本文領域に既にフォーカスがあっても、設定から戻ったときに目印を復元する", () => {
    const { focus, first, root } = setup();
    focus.remember(() => undefined);
    first.mockReturnValue(undefined);
    root.focus();
    const refocus = vi.spyOn(root, "focus");
    focus.focus();
    expect(refocus).not.toHaveBeenCalled();
    expect(root).toHaveAttribute("data-reading-focus");
    const dialog = document.createElement("div");
    dialog.tabIndex = -1;
    document.body.append(dialog);
    const trap = focusTrap(dialog, { onEscape: vi.fn() });
    dialog.focus();
    expect(root).not.toHaveAttribute("data-reading-focus");
    trap.destroy();
    expect(root).toHaveFocus();
    expect(root).toHaveAttribute("data-reading-focus");
  });

  it("別ペインやダイアログの操作中とビューの破棄後にフォーカスを奪わない", () => {
    const { focus, current, lifetime } = setup();
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    current.mockReturnValue(false);
    focus.focus();
    expect(opener).toHaveFocus();
    current.mockReturnValue(true);
    const dialog = focusTrap(document.createElement("div"), { onEscape: vi.fn() });
    try {
      focus.focus();
      expect(opener).toHaveFocus();
    } finally {
      dialog.destroy();
    }
    lifetime.abort();
    focus.focus();
    expect(opener).toHaveFocus();
  });
});
