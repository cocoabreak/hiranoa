import { describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "./engine";
import { buildSearchResults, mergeSearchResults, searchPage } from "./search-results";
import { applyHighlights, MAX_SEARCH_MATCHES } from "./search-highlight";

describe("buildSearchResults", () => {
  it("Markdownソースから行番号と前後文を生成する", async () => {
    const result = await buildSearchResults("# Title\nhello target world", "target", false);
    expect(result.items).toEqual([{ line: 2, before: "hello ", match: "target", after: " world" }]);
  });

  it("同じ行の複数一致を個別の結果にする", async () => {
    const result = await buildSearchResults("foo foo", "foo", false);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.line)).toEqual([1, 1]);
  });

  it("上限を超えると500件で打ち切る", async () => {
    const raw = Array.from({ length: MAX_SEARCH_MATCHES + 1 }, () => "match").join("\n");
    const result = await buildSearchResults(raw, "match", false);
    expect(result.items).toHaveLength(MAX_SEARCH_MATCHES);
    expect(result.truncated).toBe(true);
  });
});

describe("mergeSearchResults", () => {
  it("同じ行の装飾・通常の一致を重複なく表示し、原文だけの結果も残す", async () => {
    const raw =
      "<!-- mixed words -->\n\nA Mixed **words** B mixed words C Mixed _words_\n\nMixed **words**";
    const el = document.createElement("div");
    el.innerHTML =
      '<p data-source-line="3">A Mixed <strong>words</strong> B mixed words C Mixed <i>words</i></p><p data-source-line="5">Mixed <b>words</b></p>';
    const query = "mixed words";
    const source = await buildSearchResults(raw, query, false);
    const { hits } = await applyHighlights(el, query, false);
    const rows = mergeSearchResults(source, hits).items;
    expect(rows.map((r) => [r.line, r.match, r.markIndex])).toEqual([
      [1, "mixed words", undefined],
      [3, "Mixed words", 0],
      [3, "mixed words", 1],
      [3, "Mixed words", 2],
      [5, "Mixed words", 3],
    ]);
    expect(rows[2].before).toBe("A Mixed words B ");
  });
  it("通常の一致では前後の Markdown 記法を一覧に残す", async () => {
    const source = await buildSearchResults("**ABC** [ABC](next.md)", "ABC", false);
    const root = document.createElement("div");
    root.innerHTML = '<p data-source-line="1"><b>ABC</b> <a href="next.md">ABC</a></p>';
    const { hits } = await applyHighlights(root, "ABC", false);
    const items = mergeSearchResults(source, hits).items;
    expect(items.map((item) => item.before)).toEqual(["**", "**ABC** ["]);
    expect(items.map((item) => item.markIndex)).toEqual([0, 1]);
  });
  it("同じ行で装飾をまたぐ本文とリンク先だけの一致を取り違えない", async () => {
    const source = await buildSearchResults("A**BC** [説明](XYZ)", "ABC|XYZ", true);
    const root = document.createElement("div");
    root.innerHTML = '<p data-source-line="1">A<b>BC</b> <a href="XYZ">説明</a></p>';
    const { hits } = await applyHighlights(root, "ABC|XYZ", true);
    const result = mergeSearchResults(source, hits);
    expect(result.items.map((i) => [i.match, i.markIndex])).toEqual([
      ["ABC", 0],
      ["XYZ", undefined],
    ]);
  });
  it("装飾にまたがる正規表現に改行位置と前後文を付ける", async () => {
    const el = document.createElement("div");
    el.innerHTML = '<p data-source-line="1">最初の行\n本文で <strong>AB</strong>123 を探す</p>';
    const { hits } = await applyHighlights(el, "AB\\d+", true);
    expect(mergeSearchResults({ items: [], error: null, truncated: false }, hits).items).toEqual([
      {
        line: 2,
        match: "AB123",
        before: "最初の行\n本文で ",
        after: " を探す",
        markIndex: 0,
        crossesMarkup: true,
      },
    ]);
  });
});

describe("searchPage", () => {
  async function renderedSearch(raw: string, query: string) {
    const { html } = await renderMarkdown(raw, {
      renderers: {},
      codeTheme: "dark-plus",
      showLineNumbers: false,
    });
    const root = document.createElement("div");
    root.innerHTML = html;
    return searchPage(root, raw, query, false, false, new AbortController().signal);
  }
  it.each([
    ["撮影照合番号", [1]],
    ["記録", [3, 4]],
  ])("表の列見出しと値の表示位置を同じ原文行に対応させる %s", async (query, expected) => {
    const result = await renderedSearch(
      "| 時刻 | 写真 | 撮影照合番号 |\n|---|---|---|\n| 06:10 | A | 記録 |\n| 06:17 | B | 記録 |",
      query
    );
    expect(result.lines).toEqual(expected);
    expect(result.results.items.map((item) => item.line)).toEqual(expected);
    expect(result.results.items.map((item) => item.markIndex)).toEqual(
      expected.map((_, index) => index)
    );
  });

  it("強制改行と直後の改行を重複して数えない", async () => {
    const result = await renderedSearch("one  \ntwo  \nthree", "two");
    expect(result.lines).toEqual([2]);
    expect(result.results.items.map((item) => item.line)).toEqual([2]);
    expect((await renderedSearch("one  \ntwo  \nthree", "three")).lines).toEqual([3]);
  });
  it("装飾をまたぐ語と同じ行のリンク先にある同じ語を区別する", async () => {
    const result = await renderedSearch("A**BC** [説明](ABC)", "ABC");
    expect(result.results.items.map((row) => [row.before, row.markIndex])).toEqual([
      ["", 0],
      ["A**BC** [説明](", undefined],
    ]);
    expect(result.marks).toHaveLength(1);
  });
  it.each([
    "A**BC** [説明](ABC) \\(ABC\\)",
    "A**BC** [説明](ABC) **(ABC)**",
    "A**BC** [説明](ABC) ABC",
    "A**BC** ABC [説明](ABC)",
    "ABC [説明](ABC) ABC",
  ])("同じ単語が装飾・リンク先・本文に現れてもリンク先の前後文を残す %s", async (raw) => {
    const result = await renderedSearch(raw, "ABC");
    expect(result.marks).toHaveLength(2);
    expect(result.results.items.map((hit) => hit.markIndex)).toEqual([0, 1, undefined]);
    expect(result.results.items[2].before).toMatch(/\[説明\]\($/);
  });
  it("強調の断片上限に達しても先行する原文だけの一致を残す", async () => {
    const raw = "---\ntitle: ABC\n---\n\n" + "A**B**C*D*E\n\n".repeat(410);
    const { html } = await renderMarkdown(raw, {
      renderers: {},
      codeTheme: "dark-plus",
      showLineNumbers: false,
    });
    const root = document.createElement("div");
    root.innerHTML = html;
    const result = await searchPage(
      root,
      raw,
      "ABCDE|ABC",
      true,
      false,
      new AbortController().signal
    );
    expect(result.fragmentLimited).toBe(true);
    expect(result.marks).toHaveLength(409);
    expect(result.results.items).toHaveLength(410);
    expect(result.results.items[0]).toEqual({
      line: 2,
      match: "ABC",
      before: "title: ",
      after: "",
    });
  });
  it.each(["", "javascript"])(
    "本文に表示専用の一致があってもコードフェンスの行番号を維持する %s",
    async (language) => {
      const result = await renderedSearch("A**BC**\n\n~~~" + language + "\nABC\nABC\n~~~", "ABC");
      expect(result.lines).toEqual([1, 4, 5]);
      expect(result.results.items.map((row) => [row.line, row.markIndex])).toEqual([
        [1, 0],
        [4, 1],
        [5, 2],
      ]);
    }
  );
  it("Shiki による色分けは原文の同じ語と重ねて数えない", async () => {
    const result = await renderedSearch("~~~javascript\nconst value = 42;\n~~~", "const value");
    expect(result.results.items).toHaveLength(1);
    expect(result.results.items[0]).toMatchObject({ line: 2, markIndex: 0 });
  });
  it("ソースは行ごとに正規表現を評価し、CRLFと見出しアンカーを挟んでも位置がずれない", async () => {
    const raw = "# Source\r\nABC\r\n## Next\r\nABC";
    const root = document.createElement("code");
    const anchor = document.createElement("span");
    anchor.id = "next";
    root.append("# Source\r\nABC\r\n", anchor, "## Next\r\nABC");
    const result = await searchPage(root, raw, "^ABC$", true, true, new AbortController().signal);
    expect(result.lines).toEqual([2, 4]);
    expect(result.results.items.map((item) => item.markIndex)).toEqual([0, 1]);
    expect(result.marks.map((mark) => mark.textContent)).toEqual(["ABC", "ABC"]);
    expect(
      root.querySelectorAll('mark[data-hiranoa-screen="match"].search-match-end')
    ).toHaveLength(2);
    expect(root.textContent).toBe(raw);
    expect(root.querySelector("#next")).toBe(anchor);
  });
  it("フロントマターの後にある装飾の行番号と検索一覧を対応付ける", async () => {
    const raw = "---\ntitle: Sample\n---\n\n湖の**朝**です";
    const root = document.createElement("div");
    root.innerHTML = '<p data-source-line="2">湖の<strong>朝</strong>です</p>';
    const result = await searchPage(
      root,
      raw,
      "の朝です",
      false,
      false,
      new AbortController().signal
    );
    expect(result.lines).toEqual([5]);
    expect(result.results.items[0]).toMatchObject({ match: "の朝です", line: 5, markIndex: 0 });
  });
  it("入力を取り消したときに前のソースへハイライトを書き込まない", async () => {
    const root = document.createElement("code");
    root.textContent = "read me";
    const controller = new AbortController();
    const result = searchPage(root, "read me", "me", false, true, controller.signal);
    controller.abort();
    expect((await result).marks).toEqual([]);
    expect(root.innerHTML).toBe("read me");
  });
});

describe("検索の制限と部分的な失敗", () => {
  it.each([499, 500, 501])("%i 件で本文と一覧の打ち切りを判定する", async (count) => {
    const raw = "q ".repeat(count);
    const root = document.createElement("p");
    root.textContent = raw;
    const page = await searchPage(root, raw, "q", false, false, new AbortController().signal);
    expect(page.marks).toHaveLength(Math.min(500, count));
    expect(page.truncated).toBe(count >= 500);
    expect(page.results.truncated).toBe(count >= 500);
  });

  it("リンク先にだけ多数一致するときは本文と一覧の件数上限を分ける", async () => {
    const raw = "q\n\n[参照](#" + "q".repeat(500) + ")";
    const root = document.createElement("main");
    root.innerHTML = '<p data-source-line="1">q</p><p data-source-line="3"><a>参照</a></p>';
    const page = await searchPage(root, raw, "q", false, false, new AbortController().signal);
    expect(page.marks).toHaveLength(1);
    expect(page.truncated).toBe(false);
    expect(page.results.truncated).toBe(true);
    expect(page.results.items).toHaveLength(500);
  });

  it.each([true, false])(
    "片側の 500ms 超過で他方の結果を失わない (原文の時間超過 %s)",
    async (sourceTimeout) => {
      vi.useFakeTimers();
      const terminate = vi.fn();
      class WorkerStub extends EventTarget {
        terminate = terminate;
        onmessage?: (e: { data: unknown }) => void;
        postMessage({ texts }: { texts: string[] }) {
          const source = texts[0].startsWith("#");
          if (source === sourceTimeout) return;
          this.onmessage?.({
            data: {
              matches: [[{ index: source ? 2 : 0, length: 2 }]],
              error: null,
              truncated: false,
            },
          });
        }
      }
      vi.stubGlobal("Worker", WorkerStub);
      try {
        const root = document.createElement("main");
        root.innerHTML = '<h1 data-source-line="1">記録</h1>';
        const result = searchPage(
          root,
          "# 記録",
          "記録",
          true,
          false,
          new AbortController().signal
        );
        await vi.advanceTimersByTimeAsync(499);
        expect(terminate).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        const page = await result;
        expect(terminate).toHaveBeenCalledTimes(2);
        expect(page.error).toBe(sourceTimeout ? null : "timeout");
        expect(page.sourceError).toBe(sourceTimeout ? "timeout" : null);
        expect(page.marks).toHaveLength(sourceTimeout ? 1 : 0);
        expect(page.results.items).toHaveLength(sourceTimeout ? 0 : 1);
      } finally {
        vi.unstubAllGlobals();
        vi.useRealTimers();
      }
    }
  );
});
