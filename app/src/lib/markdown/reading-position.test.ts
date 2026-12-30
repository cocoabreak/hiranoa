import { afterEach, describe, expect, it, vi } from "vitest";
import { readingPositions } from "./reading-position";
import { namespaceViewDom } from "./view-dom";
import { buildToc } from "./toc-dom";
import { renderMarkdown } from "./engine";

const box = (y: number, h: number) => new DOMRect(0, y, 400, h);
function pane(markup: string) {
  const root = document.createElement("main");
  root.innerHTML = markup;
  Object.defineProperty(root, "clientHeight", { value: 240 });
  root.getBoundingClientRect = () => box(50, 240);
  return root;
}
function position(node: Element, y: number, h = 32) {
  node.getBoundingClientRect = () => box(50 + y, h);
}
function mockLetters(block: Element, columns: number, lineHeight: number) {
  // 実画面での折り返しは別途検証。ここでは装飾をまたぐオフセットと復元計算を確認する。
  const rect = function (this: Range) {
    const part = document.createRange();
    part.selectNodeContents(block);
    part.setEnd(this.startContainer, this.startOffset);
    return box(
      block.getBoundingClientRect().top + Math.floor(part.toString().length / columns) * lineHeight,
      lineHeight - 2
    );
  };
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: rect,
  });
}
const original = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
afterEach(() => {
  if (original) Object.defineProperty(Range.prototype, "getBoundingClientRect", original);
  else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  vi.restoreAllMocks();
});

describe("閲覧位置の基準", () => {
  const digest = "d".repeat(64);
  it("検索を閉じてノードが結合されても、長い段落内で読み始めた文字を追う", () => {
    const root = pane("<p>0123456789<em>abcdefghij</em>0123456789<mark>一致</mark>した行</p>");
    const p = root.querySelector("p")!;
    const mark = p.querySelector("mark")!;
    position(p, -20, 200);
    mockLetters(p, 10, 20);
    root.scrollTop = 500;
    const positions = readingPositions(root, "rendered");
    const target = positions.captureTarget(p, mark)!;
    expect(target.anchor?.character?.offset).toBe(30);
    expect(target.anchor?.y).toBe(40);
    mark.replaceWith(...mark.childNodes);
    p.normalize();
    mockLetters(p, 5, 30);
    expect(positions.locate(target)).toEqual({ top: 620 });
  });
  it.each(["p", "li", "pre"])("セッションの %s は本文を含めず、改行後も同じ文字を追う", (tag) => {
    const html = `<h2 id="secret">非公開</h2><${tag} data-source-line="8">本文の冒頭と<em>添付の写真</em>を照らし合わせる</${tag}>`;
    const root = pane(html);
    Object.defineProperty(root, "scrollHeight", { value: 2000 });
    root.scrollTop = 700;
    position(root.children[0], -120);
    position(root.children[1], -32, 120);
    mockLetters(root.children[1], 4, 20);
    const before = readingPositions(root, "rendered");
    const saved = before.toSession(before.capture(), digest)!;
    expect(JSON.parse(JSON.stringify(saved))).toEqual({
      digest,
      tag: tag.toUpperCase(),
      block: 1,
      line: 8,
      offset: 8,
      blockY: -32,
      y: 8,
    });
    const next = pane(html);
    position(next.children[1], 220, 80);
    mockLetters(next.children[1], 8, 30);
    const after = readingPositions(next, "rendered");
    const restored = after.fromSession(saved, digest, 700)!;
    expect(after.locate(restored)).toEqual({ top: 242 });
    expect(after.fromSession(saved, "c".repeat(64), 700)).toBeUndefined();
    expect(after.fromSession(saved, undefined, 700)).toBeUndefined();
    for (const invalid of [{ block: 3 }, { tag: "TR" }, { line: 12 }, { offset: 200 }])
      expect(after.fromSession({ ...saved, ...invalid }, digest, 700)).toBeUndefined();
  });

  it("末尾は新たな下限に合わせ、先頭は記録しない", () => {
    const root = pane('<h2 id="final">結び</h2>');
    position(root.children[0], 12);
    Object.defineProperty(root, "scrollHeight", { value: 1000 });
    const index = readingPositions(root, "rendered");
    expect(index.toSession(index.capture(), digest)).toBeUndefined();
    root.scrollTop = 760;
    const saved = index.toSession(index.capture(), digest)!;
    expect(saved.end).toBe(true);
    const restored = index.fromSession(saved, digest, 760)!;
    expect(index.locate(restored, true, 300)).toEqual({ top: 700 });
    expect(readingPositions(root, "source").fromSession(saved, digest, 760)).toBeUndefined();
  });

  it("文末の折りたたみ内は開いた後の高さで末尾に戻る", () => {
    const root = pane("<details open><summary>注</summary><p>最終段落</p></details>");
    const details = root.querySelector("details")!;
    const paragraph = root.querySelector("p")!;
    Object.defineProperty(root, "scrollHeight", { get: () => (details.open ? 1200 : 800) });
    position(paragraph, 7);
    mockLetters(paragraph, 8, 24);
    root.scrollTop = 960;
    const before = readingPositions(root, "rendered");
    const saved = before.toSession(before.capture(), digest)!;
    expect(saved).toMatchObject({ tag: "P", end: true });
    details.open = false;
    root.scrollTop = 0;
    const after = readingPositions(root, "rendered");
    const restored = after.fromSession(saved, digest, 960)!;
    expect(after.locate(restored, false)).toBeUndefined();
    expect(after.locate(restored)).toEqual({ top: 960 });
    expect(details.open).toBe(true);
  });

  it("図の上下で同じ見出しが続いても、処理中の図に待たされず同じ節に戻る", () => {
    const root = pane(
      '<h2 id="a">見出し</h2><div class="viewer-plugin--mermaid mermaid-rendered"></div><h2 id="b">見出し</h2>'
    );
    Object.defineProperty(root, "scrollHeight", { value: 8303 });
    root.scrollTop = 2954;
    position(root.children[0], -700);
    position(root.children[1], -560, 73);
    position(root.children[2], 24);
    const index = readingPositions(root, "rendered");
    const saved = index.toSession(index.capture(), digest)!;
    expect(saved).toMatchObject({ tag: "H2", block: 2, blockY: 24 });
    root.scrollTop = 0;
    position(root.children[1], 2305, 0);
    position(root.children[2], 2889);
    const restored = index.fromSession(saved, digest, 2954)!;
    expect(index.locate(restored)).toEqual({ top: 2865 });
  });

  it("frontmatter を除いた先頭行で同じ見出しを照合し、見出しの変更を無効化する", async () => {
    const { html } = await renderMarkdown("---\ntitle: Test\n---\n## 目次\n\n本文です", {
      renderers: { mermaid: false, katex: false, "markdown-dialects": false, "wiki-links": false },
      codeTheme: "dark-plus",
      showLineNumbers: false,
    });
    const root = pane(html);
    buildToc(root);
    position(root.children[0], 8);
    position(root.children[1], 65);
    const index = readingPositions(root, "rendered");
    const marker = index.capture();
    expect(marker.anchor).toMatchObject({ tag: "H2", line: "1" });
    position(root.children[0], 75);
    expect(index.matches(marker)).toBe(true);
    expect(index.locate(marker)).toEqual({ top: 67 });
    root.children[0].textContent = "目次の変更";
    expect(index.matches(marker)).toBe(false);
  });

  it("非表示中は矩形を計測せず、末尾の追記と対象段落の削除を区別する", () => {
    const html = '<p data-source-line="1">続きを読んでいた箇所</p>';
    const visible = pane(html);
    position(visible.children[0], 16);
    mockLetters(visible.children[0], 8, 23);
    const saved = readingPositions(visible, "rendered").capture();
    const hidden = pane(html + '<p data-source-line="3">末尾への追記</p>');
    hidden.style.display = "none";
    const blockRect = vi.spyOn(hidden.children[0], "getBoundingClientRect");
    const charRect = vi.spyOn(Range.prototype, "getBoundingClientRect");
    const index = readingPositions(hidden, "rendered");
    expect(index.matches(saved)).toBe(true);
    hidden.children[0].remove();
    expect(index.matches(saved)).toBe(false);
    expect(blockRect).not.toHaveBeenCalled();
    expect(charRect).not.toHaveBeenCalled();
    charRect.mockRestore();
  });

  it("引用内の繰り返す段落は順序と行で区別する", () => {
    const root = pane(
      '<blockquote><p data-source-line="1">同じ文</p><p data-source-line="3">同じ文</p></blockquote>'
    );
    const [first, second] = root.querySelectorAll("p");
    position(root.children[0], -80, 185);
    position(first, -80);
    position(second, 6);
    mockLetters(second, 10, 24);
    const index = readingPositions(root, "rendered");
    const saved = index.capture();
    expect(saved.anchor).toMatchObject({ tag: "P", blockIndex: 2, line: "3" });
    position(second, 35);
    expect(index.locate(saved)?.top).toBe(29);
  });

  it("下方の閉じた折りたたみの矩形を飛ばし、展開中に記録した段落だけを再表示する", () => {
    const root = pane(
      '<h2 id="before">直前</h2><p>本文</p><details><summary>注</summary><p>対象</p></details><details><summary>別</summary><p>別の段落</p></details><h2 id="after">次の節</h2>'
    );
    const [first, other] = root.querySelectorAll("details");
    const inside = first.querySelector("p")!;
    position(root.children[0], 24);
    position(root.children[1], 90);
    position(root.children[4], 815);
    inside.getBoundingClientRect = () => (first.open ? box(60, 32) : new DOMRect());
    const index = readingPositions(root, "rendered");
    expect(index.capture()).toMatchObject({ heading: "before", anchor: { y: 24 } });
    first.open = true;
    position(root.children[0], -120);
    position(root.children[1], -68);
    mockLetters(inside, 8, 30);
    const saved = index.capture();
    expect(saved.anchor).toMatchObject({ blockIndex: 2, tag: "P", y: 10 });
    first.open = false;
    expect(index.locate(saved, false)).toBeUndefined();
    expect(first.open).toBe(false);
    expect(index.locate(saved)).toEqual({ top: 0 });
    expect(first.open).toBe(true);
    expect(other.open).toBe(false);
  });

  it("行番号付きコード内では同じ文字が続いても先頭の可視行を保ち、横位置には触れない", () => {
    const root = pane(
      '<pre class="shiki line-numbers" data-source-line="4"><code><span class="line">abc</span>\n<span class="line"><span>abc</span></span>\n<span class="line">abc</span></code></pre>'
    );
    const pre = root.firstElementChild!;
    position(pre, -27, 80);
    mockLetters(pre, 4, 22);
    const index = readingPositions(root, "rendered");
    const saved = index.capture();
    expect(saved.anchor).toMatchObject({ tag: "PRE", line: "4", character: { offset: 8 }, y: 17 });
    pre.scrollLeft = 45;
    position(pre, 15, 160);
    mockLetters(pre, 4, 40);
    expect(index.locate(saved)?.top).toBe(78);
    expect(pre.scrollLeft).toBe(45);
  });

  it("同名の見出しを論理 ID で区別し、ペインや直前の図の高さに依存しない", () => {
    const html = "<h2>節</h2><p>前</p><h2>節</h2>";
    const left = pane(html),
      right = pane(html);
    for (const [root, id] of [
      [left, "a"],
      [right, "b"],
    ] as const) {
      buildToc(root);
      namespaceViewDom(root, id);
      position(root.children[0], -150);
      position(root.children[1], -83);
    }
    position(left.children[2], 24);
    position(right.children[2], -70);
    left.scrollTop = 2100;
    right.scrollTop = 2198;
    const marker = readingPositions(left, "rendered").capture();
    expect(marker.heading).toBe("節-1");
    expect(readingPositions(right, "rendered").locate(marker)).toEqual({ top: 2104 });
  });

  it("太字・強調・リンクをまたいで最初の可視文字を再特定し、変更された文脈は拒否する", () => {
    const root = pane(
      '<h3 id="intro">節</h3><p data-source-line="3">同じ段落</p><p data-source-line="5">a<b>bc</b>d<a>ef</a>gh<mark>ij</mark>klmnop</p>'
    );
    position(root.children[0], -160);
    position(root.children[1], -90);
    const block = root.children[2];
    position(block, -14, 100);
    mockLetters(block, 8, 29);
    const source = readingPositions(root, "rendered");
    const saved = source.capture();
    expect(saved.anchor).toMatchObject({
      section: "intro",
      line: "5",
      blockIndex: 2,
      character: { offset: 8 },
      y: 15,
    });
    block.textContent = "abcdefghijklmnop";
    position(block, 40, 180);
    mockLetters(block, 4, 46);
    expect(source.matches(saved)).toBe(true);
    expect(source.locate(saved)?.top).toBe(117);
    block.textContent = "abcdefghxxklmnop";
    expect(source.matches(saved)).toBe(false);
    expect(source.locate(saved)).toEqual({ top: 54 });
  });

  it.each(["😀", "e\u0301", "👩‍💻"])("結合文字を含む %s の途中を選ばない", (word) => {
    const root = pane("<ul><li>abcd" + word + "xyz</li></ul>");
    const li = root.querySelector("li")!;
    position(li, -20, 100);
    mockLetters(li, 4, 30);
    const point = readingPositions(root, "rendered").capture();
    expect(point.anchor?.character?.offset).toBe(4);
    expect(point.anchor?.y).toBe(10);
  });

  it("図の高さが未確定の間は枠に仮移動し、描画後は図内の比率を使う", () => {
    const root = pane(
      '<div class="viewer-plugin--mermaid mermaid-rendered"><svg><foreignObject><p>label</p></foreignObject></svg></div>'
    );
    const node = root.firstElementChild!;
    position(node, -60, 240);
    const saved = readingPositions(root, "rendered").capture();
    expect(saved.anchor?.ratio).toBe(0.25);
    const dest = pane('<div class="viewer-plugin--mermaid mermaid-pending"></div>');
    const diagram = dest.firstElementChild!;
    const index = readingPositions(dest, "rendered");
    position(diagram, 600, 0);
    expect(index.locate(saved)).toEqual({ top: 598, provisional: true });
    position(diagram, 599.75, 0);
    const rounded = Math.round(index.locate(saved)!.top);
    expect(599.75 - rounded).toBeGreaterThan(0);
    diagram.classList.replace("mermaid-pending", "mermaid-rendered");
    position(diagram, 600, 100);
    expect(index.locate(saved)).toEqual({ top: 625 });
    expect(index.matches(saved)).toBe(false);
  });

  it("画像を囲む段落の余白より、画像内の位置を優先する", () => {
    const root = pane('<p><span><img alt="sample"><button>拡大</button></span></p>');
    const img = root.querySelector("img")!;
    position(root.children[0], -85, 360);
    position(img, -75, 300);
    const saved = readingPositions(root, "rendered").capture();
    expect(saved.anchor?.ratio).toBe(0.25);
    Object.defineProperty(img, "naturalWidth", { value: 240 });
    position(img, 0, 200);
    expect(readingPositions(root, "rendered").locate(saved)?.top).toBe(50);
  });

  it("閉じた表の行に矩形が残っていても、次の見える段落を復元する", () => {
    const root = pane(
      "<details><summary>一覧</summary><table><tr><td>A</td></tr><tr><td>B</td></tr></table></details><p>続き</p>"
    );
    const rows = root.querySelectorAll("tr");
    for (const row of rows) Object.defineProperty(row, "checkVisibility", { value: () => false });
    position(rows[0], -25);
    position(rows[1], 8);
    const p = root.querySelector("p")!;
    position(p, 14);
    mockLetters(p, 4, 20);
    const index = readingPositions(root, "rendered");
    const saved = index.capture();
    expect(saved.anchor).toMatchObject({ tag: "P", blockIndex: 2 });
    position(p, 24);
    expect(index.locate(saved)?.top).toBe(10);
    expect(root.querySelector("details")!.open).toBe(false);
  });

  it("表は行を基準にして横位置を変更しない", () => {
    const root = pane("<table><tbody><tr><td>A</td></tr><tr><td>B</td></tr></tbody></table>");
    const rows = root.querySelectorAll("tr");
    position(rows[0], -80);
    position(rows[1], -8);
    const index = readingPositions(root, "rendered");
    const saved = index.capture();
    expect(saved.anchor).toMatchObject({ tag: "TR", blockIndex: 1 });
    Object.defineProperty(root, "scrollHeight", { value: 1200 });
    const row = index.toSession({ ...saved, top: 100 }, digest);
    expect(index.fromSession(row, digest, 100)?.anchor).toMatchObject({
      tag: "TR",
      blockIndex: 1,
      blockY: -8,
    });
    root.firstElementChild!.scrollLeft = 40;
    position(rows[1], 23);
    expect(index.locate(saved)?.top).toBe(31);
    expect(root.firstElementChild!.scrollLeft).toBe(40);
  });

  it.each(["source", "safe"] as const)(
    "%s は空アンカーとコピー操作を含めずソース位置を保持",
    (mode) => {
      const root = pane(
        '<section class="safe-mode"><button>copy</button><pre><code data-source-content>前半です<span aria-hidden="true" id="section"></span>次の見出し以降</code></pre></section>'
      );
      const el = root.querySelector(mode === "safe" ? "pre" : "code")!;
      position(el, -12, 90);
      mockLetters(el, 4, 20);
      const index = readingPositions(root, mode, [
        { id: "section", utf16Offset: 4, level: 2, text: "次の見出し" },
      ]);
      expect(index.capture()).toMatchObject({
        heading: "section",
        anchor: { y: 8, character: { offset: 4 } },
      });
    }
  );

  it("取得できる要素がなければ同じ版だけ数値を使う", () => {
    const root = pane("");
    root.scrollTop = 937;
    const index = readingPositions(root, "rendered");
    const saved = index.capture();
    expect(index.locate(saved)).toEqual({ top: 937 });
    expect(index.matches(saved)).toBe(false);
  });
});
