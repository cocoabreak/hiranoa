import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  applyHighlights,
  MAX_HIGHLIGHT_FRAGMENTS,
  clearHighlights,
  findTextMatches,
  setCurrentMatch,
  watchSearchLinks,
} from "./search-highlight";

describe("applyHighlights", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
  });

  it("リテラル一致箇所をmarkでラップする", async () => {
    container.innerHTML = "<p>hello world</p>";
    const { marks, error } = await applyHighlights(container, "world", false);
    expect(error).toBeNull();
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("world");
    expect(marks[0]).toBe(container.querySelector("mark.search-match"));
    expect(marks[0]).toHaveAttribute("data-hiranoa-screen", "match");
    expect(marks[0]).toHaveClass("search-match-end");
  });

  it("太字をまたいだ一致と隣の一致にそれぞれ一組の端を付ける", async () => {
    const original = '<p><strong>朝の光</strong>が<a href="#lake">水面</a>朝の光が水面</p>';
    container.innerHTML = original;
    const { marks } = await applyHighlights(container, "朝の光が水面", false);
    const pieces = [...container.querySelectorAll('[data-hiranoa-screen="match"]')];
    expect(marks).toHaveLength(2);
    expect(
      pieces.map((el) => [el.textContent, el.matches("mark"), el.matches(".search-match-end")])
    ).toEqual([
      ["朝の光", true, false],
      ["が", false, false],
      ["水面", false, true],
      ["朝の光が水面", true, true],
    ]);
    setCurrentMatch(marks[0], true);
    expect([...container.querySelectorAll(".search-match-current")]).toEqual(pieces.slice(0, 3));
    setCurrentMatch(marks[0], false);
    setCurrentMatch(marks[1], true);
    expect([...container.querySelectorAll(".search-match-current")]).toEqual([pieces[3]]);
    clearHighlights(container, true);
    expect(container.innerHTML).toBe(original);
  });

  it("リンクをまたぐ検索の間だけ折り返しを監視し、原文を変更しない", async () => {
    const original = '<p>次は<a href="#shore">岸辺の記録</a>へ。</p><p>次は岸辺へ。</p>';
    container.innerHTML = original;
    const { marks } = await applyHighlights(container, "次は岸辺", false);
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = observe;
        disconnect = disconnect;
      }
    );
    try {
      const controller = new AbortController();
      watchSearchLinks(container, [marks[1]], controller.signal);
      expect(observe).not.toHaveBeenCalled();
      watchSearchLinks(container, marks, controller.signal);
      expect(observe).toHaveBeenCalledExactlyOnceWith(container.firstChild);
      controller.abort();
      expect(disconnect).toHaveBeenCalledOnce();
      clearHighlights(container, true);
      expect(container.innerHTML).toBe(original);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("複数段落を含むリンク全体の走査は再計測ごとに 1 回だけ", async () => {
    container.innerHTML =
      '<a href="#day" style="display:inline">' + "<p>朝の記録</p>".repeat(20) + "</a>";
    const { marks } = await applyHighlights(container, "朝", false);
    expect(marks).toHaveLength(20);
    const link = container.querySelector("a")!;
    // jsdom には組版がないため、リンクは複数行、文字の行間は十分とする。
    Object.assign(link, { getClientRects: () => [new DOMRect(), new DOMRect()] });
    const range = Object.assign(document.createRange(), { getClientRects: () => [] });
    const ranges = vi.spyOn(document, "createRange").mockReturnValue(range);
    const scans = vi.spyOn(document, "createTreeWalker");
    document.body.append(container);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    );
    const controller = new AbortController();
    try {
      const measure = watchSearchLinks(container, marks, controller.signal);
      measure?.();
      expect(scans).toHaveBeenCalledExactlyOnceWith(link, NodeFilter.SHOW_TEXT);
      expect(link.querySelectorAll(".search-link-outer")).toHaveLength(1);
      measure?.();
      expect(scans).toHaveBeenCalledTimes(2);
    } finally {
      controller.abort();
      container.remove();
      scans.mockRestore();
      ranges.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("大文字小文字を区別しない", async () => {
    container.innerHTML = "<p>Hello HELLO hello</p>";
    const { marks } = await applyHighlights(container, "hello", false);
    expect(marks).toHaveLength(3);
  });

  it("複数のテキストノードにまたがるマッチを検出する", async () => {
    container.innerHTML = "<p>foo</p><p>bar</p><p>foo</p>";
    const { marks } = await applyHighlights(container, "foo", false);
    expect(marks).toHaveLength(2);
  });

  it("正規表現モードでパターンマッチする", async () => {
    container.innerHTML = "<p>foo1 foo2 bar3</p>";
    const { marks } = await applyHighlights(container, "foo\\d", true);
    expect(marks.map((m) => m.textContent)).toEqual(["foo1", "foo2"]);
  });

  it("リテラルモードでは正規表現特殊文字をそのまま検索する", async () => {
    container.innerHTML = "<p>a.b a1b</p>";
    const { marks } = await applyHighlights(container, "a.b", false);
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("a.b");
  });

  it("不正な正規表現の場合はエラーを返し例外を投げない", async () => {
    container.innerHTML = "<p>hello</p>";
    const { marks, error } = await applyHighlights(container, "(", true);
    expect(marks).toHaveLength(0);
    expect(error).toBe("invalid");
  });

  it("大文字小文字の変換で長さが変わる文字があっても元の位置を強調する", async () => {
    container.innerHTML = "<p>İ🌲a<strong>.B</strong>🌳</p>";
    const result = await applyHighlights(container, "A.b", false);
    expect(result.hits[0].match).toBe("a.B");
    expect(result.marks[0].textContent).toBe("a");
    expect(container.querySelector("strong .search-match-part")?.textContent).toBe(".B");
    clearHighlights(container);
    expect(container.innerHTML).toBe("<p>İ🌲a<strong>.B</strong>🌳</p>");
  });

  it("空文字マッチのパターンで無限ループしない", async () => {
    container.innerHTML = "<p>abc</p>";
    const { marks } = await applyHighlights(container, "x*", true);
    expect(marks.length).toBeGreaterThanOrEqual(0);
  });

  it("マッチなしの場合は空配列を返す", async () => {
    container.innerHTML = "<p>hello</p>";
    const { marks, error } = await applyHighlights(container, "notfound", false);
    expect(marks).toHaveLength(0);
    expect(error).toBeNull();
  });

  it("空クエリの場合は何もしない", async () => {
    container.innerHTML = "<p>hello</p>";
    const { marks, error } = await applyHighlights(container, "", false);
    expect(marks).toHaveLength(0);
    expect(error).toBeNull();
  });
});

describe("clearHighlights", () => {
  it("mark要素を取り除きテキストノードに戻す", () => {
    const container = document.createElement("div");
    container.innerHTML = '<p>hello <mark class="search-match">world</mark></p>';

    clearHighlights(container);

    expect(container.querySelectorAll("mark.search-match")).toHaveLength(0);
    expect(container.textContent).toBe("hello world");
  });

  it("同じクラス名の文書側の装飾は解除しない", async () => {
    const el = document.createElement("div");
    const markup =
      '<p>A<span class="search-match-part"><a href="#b">BC</a></span><mark class="search-match"><i>D</i></mark></p>';
    el.innerHTML = markup;
    const link = el.querySelector("a");
    await applyHighlights(el, "ABC", false);
    clearHighlights(el);
    expect(el.innerHTML).toBe(markup);
    expect(el.querySelector("a")).toBe(link);
  });

  it("再度applyHighlightsしても正しく動作する", async () => {
    const container = document.createElement("div");
    container.innerHTML = "<p>hello world</p>";
    await applyHighlights(container, "hello", false);

    clearHighlights(container);
    const { marks } = await applyHighlights(container, "world", false);

    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("world");
  });
});

describe("per-view regex cancellation", () => {
  it.each(["constructor", "postMessage", "onerror", "onmessageerror"])(
    "%s の失敗を構文エラーや時間超過と混同しない",
    async (stage) => {
      const terminate = vi.fn();
      vi.stubGlobal(
        "Worker",
        class extends EventTarget {
          terminate = terminate;
          onerror?: () => void;
          constructor() {
            super();
            if (stage === "constructor") throw Error("no worker");
          }
          postMessage() {
            if (stage === "postMessage") throw Error("failed");
            if (stage === "onerror") this.onerror?.();
            if (stage === "onmessageerror") this.dispatchEvent(new MessageEvent("messageerror"));
          }
        }
      );
      try {
        const result = await findTextMatches(["text"], "text", true);
        expect(result.error).toBe("failure");
        expect(terminate).toHaveBeenCalledTimes(stage === "constructor" ? 0 : 1);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );
  it("片側のキャンセルがそのWorkerだけを終了する", async () => {
    const workers: { terminate: ReturnType<typeof vi.fn> }[] = [];
    class TestWorker extends EventTarget {
      terminate = vi.fn();
      postMessage = vi.fn();
      constructor() {
        super();
        workers.push(this);
      }
    }
    vi.stubGlobal("Worker", TestWorker);
    try {
      const left = new AbortController();
      const right = new AbortController();
      const a = findTextMatches(["left"], "left", true, 500, left.signal);
      const b = findTextMatches(["right"], "right", true, 500, right.signal);
      left.abort();
      await a;
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      expect(workers[1].terminate).not.toHaveBeenCalled();
      right.abort();
      await b;
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("装飾をまたぐ本文検索", () => {
  it("1 件の全断片を強調し、検索終了時はマークアップとリンクを保つ", async () => {
    const el = document.createElement("div");
    const markup =
      '<p data-source-line="2">湖の<strong>ほとり<em>で</em></strong><a href="notes.md">野鳥</a>を見る</p>';
    el.innerHTML = markup;
    const link = el.querySelector("a");
    const { marks, hits } = await applyHighlights(
      el,
      "のほとりで野鳥を",
      false,
      undefined,
      undefined,
      3
    );
    expect(marks).toHaveLength(1);
    expect(hits).toEqual([
      { line: 5, before: "湖", match: "のほとりで野鳥を", after: "見る", crossesMarkup: true },
    ]);
    setCurrentMatch(marks[0], true);
    expect(
      [...el.querySelectorAll(".search-match-current")].map((e) => e.textContent).join("")
    ).toBe("のほとりで野鳥を");
    setCurrentMatch(marks[0], false);
    expect(el.querySelector(".search-match-current")).toBeNull();
    clearHighlights(el);
    expect(el.innerHTML).toBe(markup);
    expect(el.querySelector("a")).toBe(link);
  });
  it("同じテキストノードで前の一致が終わり、次の一致が始まっても分けて移動できる", async () => {
    const el = document.createElement("div");
    el.innerHTML = '<p data-source-line="3"><i>AB</i>C abc A<code>b</code>C</p>';
    const { marks, hits } = await applyHighlights(el, "a[b]c", true);
    expect(hits.map((hit) => hit.match)).toEqual(["ABC", "abc", "AbC"]);
    expect(marks).toHaveLength(3);
    setCurrentMatch(marks[2], true);
    expect(el.querySelectorAll(".search-match-current")).toHaveLength(3);
    expect(el.querySelector("i .search-match-current")).toBeNull();
    clearHighlights(el);
    expect(el.innerHTML).toBe('<p data-source-line="3"><i>AB</i>C abc A<code>b</code>C</p>');
  });
  it("段落と表のセル、明示的な改行、画像、非表示要素、操作部品を境に分ける", async () => {
    const el = document.createElement("div");
    el.innerHTML =
      '<p>a</p><p>b</p><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table><p>a<br>b a<img>b a<span hidden>ab</span>b a<button>ab</button>b a<span aria-hidden="true">ab</span>b</p>';
    expect((await applyHighlights(el, "ab", false)).marks).toHaveLength(0);
  });
  it("多数の断片を含む一致は途中まで描画せず、先行する完全な一致だけを残す", async () => {
    const el = document.createElement("div");
    const markup = "<p>ABC</p><p>" + "<i>A</i>".repeat(MAX_HIGHLIGHT_FRAGMENTS) + "</p><p>ABC</p>";
    el.innerHTML = markup;
    const result = await applyHighlights(el, ".+", true);
    expect(result.fragmentLimited).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.hits.map((item) => item.match)).toEqual(["ABC"]);
    expect(result.marks).toHaveLength(1);
    expect(el.querySelectorAll(".search-match-part")).toHaveLength(0);
    clearHighlights(el, true);
    expect(el.innerHTML).toBe(markup);
  });
  it("同じ段落内の最初の一致が断片の上限を超えても、未完成のマークを作らない", async () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>" + "<b>A</b>".repeat(MAX_HIGHLIGHT_FRAGMENTS + 1) + "</p>";
    const result = await applyHighlights(el, "A+", true);
    expect(result.fragmentLimited).toBe(true);
    expect(result.marks).toHaveLength(0);
    expect(el.querySelector("mark,span")).toBeNull();
  });
  it("500 件で打ち切り、装飾部分を別の件数に加えない", async () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>" + "a<strong>b</strong> ".repeat(501) + "</p>";
    const result = await applyHighlights(el, "ab", false);
    expect(result.truncated).toBe(true);
    expect(result.marks).toHaveLength(500);
    expect(el.querySelectorAll("mark")).toHaveLength(500);
    expect(el.textContent).toBe("ab ".repeat(501));
  });
  it("非同期検索が中断された場合は元の DOM を変更しない", async () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>a<strong>b</strong></p>";
    const controller = new AbortController();
    const task = applyHighlights(el, "ab", false, undefined, controller.signal);
    controller.abort();
    expect((await task).marks).toHaveLength(0);
    expect(el.innerHTML).toBe("<p>a<strong>b</strong></p>");
  });
});
