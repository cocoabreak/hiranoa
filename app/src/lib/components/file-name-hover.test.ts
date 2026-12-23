import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observeName } from "./file-name";

const name = "湖畔の観察記録と写真照合のための長いファイル名・第１班.md";
const tip = () => document.querySelector<HTMLElement>("[data-full-name]");
const advance = (ms: number) => vi.advanceTimersByTime(ms);

function setup(tab = false, short = true) {
  const item = document.createElement("div");
  item.setAttribute("role", "treeitem");
  item.dataset.treeIndex = "1";
  const row = document.createElement("div");
  row.setAttribute(tab ? "data-tab-drag-handle" : "data-tree-row", "");
  const label = document.createElement("span");
  row.append(label);
  item.append(row);
  document.body.append(item);

  const lifetime = new AbortController();
  Object.defineProperties(label, {
    scrollWidth: { value: short ? 300 : 100 },
    clientWidth: { value: 160 },
  });
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 224, 20));
  // jsdom はポインター入力で :hover を更新しない。
  const matches = row.matches.bind(row);
  vi.spyOn(row, "matches").mockImplementation((s) => s === ":hover" || matches(s));
  observeName(label, name, tab ? "notes / " + name : undefined, () => {}, lifetime.signal);
  const pointer = (type: string, pointerType = "mouse", buttons = 0) =>
    row.dispatchEvent(new PointerEvent(type, { pointerType, buttons, detail: 1 }));
  const enter = () => pointer("pointerenter");
  const click = () => {
    pointer("pointerdown", "mouse", 1);
    pointer("pointerup");
    pointer("click");
  };
  const escape = () => {
    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { pointer, row, item, enter, click, escape, lifetime };
}

describe("ファイル名の全文表示", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private notify: (entries: unknown[]) => void) {}
        observe(target: Element) {
          this.notify([{ target, contentRect: { width: 160 } }]);
        }
        unobserve() {}
      }
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private notify: (entries: unknown[]) => void) {}
        observe(target: Element) {
          this.notify([{ target, isIntersecting: true }]);
        }
        unobserve() {}
      }
    );
  });

  afterEach(() => {
    window.dispatchEvent(new Event("blur"));
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("初回は250ms、クリック後は静止していても350msで再表示する", () => {
    const { enter, click, row } = setup();
    enter();
    advance(249);
    expect(tip()).toBeNull();
    advance(1);
    expect(tip()?.textContent).toBe(name);
    expect(row.hasAttribute("data-name-visible")).toBe(true);
    click();
    advance(349);
    expect(tip()).toBeNull();
    expect(row.hasAttribute("data-name-visible")).toBe(false);
    advance(1);
    expect(tip()?.textContent).toBe(name);
  });

  it("表示前のクリックで待ち直し、行内の移動では延長しない", () => {
    const { enter, click, pointer } = setup();
    enter();
    advance(120);
    click();
    advance(200);
    pointer("pointermove");
    advance(149);
    expect(tip()).toBeNull();
    advance(1);
    expect(tip()?.textContent).toBe(name);
  });

  it.each([100, 350])("入って %i ms 後の Esc は表示中だけ消費し、離れるまで再表示しない", (ms) => {
    const { enter, escape, click, pointer } = setup();
    enter();
    advance(ms);
    expect(escape()).toBe(ms >= 250);
    advance(500);
    expect(tip()).toBeNull();
    click();
    advance(500);
    expect(tip()).toBeNull();
    pointer("pointerleave");
    enter();
    advance(250);
    expect(tip()?.textContent).toBe(name);
  });

  it.each(["離脱", "スクロール", "ホイール", "失焦", "行移動", "破棄", "キー操作"])(
    "%sで古い行の再表示を取り消す",
    (reason) => {
      const { enter, click, pointer, item, lifetime } = setup();
      enter();
      click();
      if (reason === "離脱") pointer("pointerleave");
      if (reason === "スクロール") item.dispatchEvent(new Event("scroll"));
      if (reason === "ホイール") item.dispatchEvent(new WheelEvent("wheel"));
      if (reason === "失焦") window.dispatchEvent(new Event("blur"));
      if (reason === "行移動") item.dataset.treeIndex = "2";
      if (reason === "破棄") lifetime.abort();
      if (reason === "キー操作") window.dispatchEvent(new KeyboardEvent("keydown", { key: "F6" }));
      advance(500);
      expect(tip()).toBeNull();
    }
  );

  it("短い名前やタッチ、ボタンを押したままの通過では表示しない", () => {
    const plain = setup(false, false);
    plain.enter();
    advance(400);
    expect(tip()).toBeNull();
    plain.click();
    const { pointer } = setup();
    pointer("pointerenter", "touch");
    pointer("click", "touch");
    pointer("pointerenter", "mouse", 1);
    advance(500);
    expect(tip()).toBeNull();
  });

  it("押したままの待機、右クリック、キーボード由来の click では予約しない", () => {
    const { enter, pointer, row } = setup();
    enter();
    pointer("pointerdown", "mouse", 1);
    advance(500);
    expect(tip()).toBeNull();
    row.dispatchEvent(new PointerEvent("click", { button: 2, detail: 1 }));
    row.click();
    advance(500);
    expect(tip()).toBeNull();
  });

  it("本文のスクロールは再表示を妨げず、IME変換中のEscは消費しない", () => {
    const { enter, click } = setup();
    const composing = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, cancelable: true })
      );
    const article = document.createElement("article");
    document.body.append(article);
    enter();
    click();
    article.dispatchEvent(new Event("scroll"));
    expect(composing()).toBe(true);
    advance(350);
    expect(tip()?.textContent).toBe(name);
    article.dispatchEvent(new Event("scroll"));
    expect(tip()?.textContent).toBe(name);
    expect(composing()).toBe(true);
    expect(tip()?.textContent).toBe(name);
  });

  it("ツリーのスクロールでは表示中の全文と目印を取り除く", () => {
    const { enter, item, row } = setup();
    enter();
    advance(250);
    expect(tip()?.textContent).toBe(name);
    item.dispatchEvent(new Event("scroll"));
    expect(tip()).toBeNull();
    expect(row.hasAttribute("data-name-visible")).toBe(false);
  });

  it.each(["wheel", "PageDown"])("本文への %s は妨げず、全文と目印を閉じる", (input) => {
    const { enter, row } = setup();
    const article = document.createElement("article");
    document.body.append(article);
    enter();
    advance(250);
    tip()!.dispatchEvent(new WheelEvent("wheel"));
    expect(tip()?.textContent).toBe(name);
    const event =
      input === "wheel"
        ? new WheelEvent("wheel", { cancelable: true })
        : new KeyboardEvent("keydown", { key: input, cancelable: true });
    expect(article.dispatchEvent(event)).toBe(true);
    expect(tip()).toBeNull();
    expect(row.hasAttribute("data-name-visible")).toBe(false);
  });

  it("タブは従来どおり350msでパスを出し、クリック後には再表示しない", () => {
    const { enter, click, row } = setup(true);
    enter();
    advance(349);
    expect(tip()).toBeNull();
    advance(1);
    expect(tip()?.textContent).toBe("notes / " + name);
    expect(row.hasAttribute("data-name-visible")).toBe(false);
    click();
    advance(500);
    expect(tip()).toBeNull();
  });
});
