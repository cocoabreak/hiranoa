import { describe, expect, it, vi } from "vitest";
import MarkdownIt from "markdown-it";
import { createMarkdownRenderSession } from "./engine";
import { LONG_DOCUMENT_LENGTH, renderSimpleDocument } from "./long-document";
import { buildToc, scrollToAnchor } from "./toc-dom";
import { logicalElementId, namespaceViewDom } from "./view-dom";
import { protectExternalImages } from "./external-images";

const options = {
  renderers: { katex: true, mermaid: true, "markdown-dialects": true, "wiki-links": true },
  codeTheme: "dark-plus",
  showLineNumbers: false,
};
const pad = "\n\n" + " ".repeat(LONG_DOCUMENT_LENGTH);
function toHtml(source: string) {
  const template = document.createElement("template");
  template.innerHTML = source;
  return template.innerHTML;
}

describe("長文の構造化 Markdown 描画", () => {
  it.each([
    "# 見出し\n\n文章に **強調**、*斜体*、~~打ち消し~~、`<b>&`、:trophy:。\n次の行  \n改行\n\n---\n\n## 見出し",
    '前書き\n\n[日本語](./guide/日本語.md#見出し "No <img> & no \\"code\\"")\n\n[章](#chapter) と https://example.org',
    "## Lists\n\n- first\n  - inner\n- second\n\n4. four\n5. five\n\n> quote\n>\n> [text](note.md)",
    "|左|右|中央|\n|:--|--:|:-:|\n|**a**|b|[c](note.md)|",
    "---\ntags: [test]\n---\n# Heading\n\n[link](doc.md)\n\nBody",
  ])("通常経路のDOMと一致する %s", async (source) => {
    const session = createMarkdownRenderSession();
    const regular = await session.render(source, options);
    const large = await session.render(source + pad, options);
    expect(regular.simple).toBeUndefined();
    expect(large.simple).toBe(true);
    expect(large.frontmatter).toEqual(regular.frontmatter);
    expect(toHtml(large.html)).toBe(toHtml(regular.html));
    expect(protectExternalImages(large.html).blockedCount).toBe(0);
  });
  it("実際の長文でもリンクを1つ入れただけで通常経路へ戻らない", async () => {
    const source =
      "# Field notes\n\n" + "Birds in **the park**.\n\n".repeat(3200) + "[Next](related.md)";
    const output = await createMarkdownRenderSession().render(source, options);
    expect(output.simple).toBe(true);
    expect(output.html).toContain('href="related.md"');
    expect(output.html.match(/<strong>/g)).toHaveLength(3200);
  });
  it("長文を左右に分割しても重複見出しへの本文リンクは自分のペインを参照する", async () => {
    const rendered = await createMarkdownRenderSession().render(
      "# Lake\n\n## Lake\n\n[Next](#lake-1)" + pad,
      options
    );
    expect(rendered.simple).toBe(true);
    for (const scope of ["left", "right"]) {
      const root = document.createElement("div");
      root.innerHTML = rendered.html;
      buildToc(root);
      namespaceViewDom(root, scope, { headingsOnly: true });
      const target = root.querySelector("h2")!;
      expect(logicalElementId(target)).toBe("lake-1");
      expect(target.id).toBe(scope + "-lake-1");
      expect(root.querySelector("a")?.getAttribute("href")).toBe("#lake-1");
      target.scrollIntoView = vi.fn();
      scrollToAnchor(root, "lake-1");
      expect(target.scrollIntoView).toHaveBeenCalledOnce();
    }
  });
  it("生HTMLと外部画像には通常のサニタイズと取得制限が適用される", async () => {
    const output = await createMarkdownRenderSession().render(
      "# title\n\n<img src='https://example.test/asset' onerror='bad()'>\n\n<script>bad()</script>" +
        pad,
      options
    );
    expect(output.simple).toBeUndefined();
    expect(output.html).not.toMatch(/<script|onerror/);
    const protectedResult = protectExternalImages(output.html);
    expect(protectedResult.blockedCount).toBe(1);
    expect(protectedResult.html).not.toContain(" src=");
  });
  it.each([
    "![](img.png)",
    "- [x] task",
    "[[other]]",
    "note[^1]\n\n[^1]: footnote",
    "$x^2$",
    "~~~mermaid\ngraph LR\n A-->B\n~~~",
    "> [!NOTE]\n> Hi",
  ])("専用のレンダラーに委ねる %s", async (markup) => {
    const output = await createMarkdownRenderSession().render(markup + pad, options);
    expect(output.simple).toBeUndefined();
    expect(output.html).toBeTruthy();
  });
  it("HTMLに見えるエンティティ、属性値、コードの中身を文字列として出力する", async () => {
    const result = await createMarkdownRenderSession().render(
      '&lt;script&gt;alert()&lt;/script&gt; `<img src=x>` [safe](guide.md "&quot; onfocus=&quot;x")' +
        pad,
      options
    );
    expect(result.simple).toBe(true);
    const el = document.createElement("div");
    el.innerHTML = result.html;
    expect(el.querySelector("script,img,[onfocus]")).toBeNull();
    expect(el.querySelector("a")?.getAttribute("title")).toBe('" onfocus="x');
    expect(el.querySelector("code")?.textContent).toBe("<img src=x>");
  });
  it("拡張が追加した属性、未知のタグ、許可外のURLを高速経路に通さない", () => {
    const md = new MarkdownIt();
    const data = md.parse("[label](doc.md)", {});
    const link = data[1].children![0];
    for (const value of [
      "javascript:alert(1)",
      "java\nscript:bad",
      "data:text/html,hello",
      "file:///tmp/none",
    ]) {
      link.attrSet("href", value);
      expect(renderSimpleDocument(data)).toBeNull();
    }
    link.attrSet("href", "safe.md");
    link.attrSet("onfocus", "bad()");
    expect(renderSimpleDocument(data)).toBeNull();
    const table = md.parse("|x|\n|--|\n|y|", {});
    table.find((t) => t.tag === "td")!.attrSet("style", "background:url(x)");
    expect(renderSimpleDocument(table)).toBeNull();
    const h = md.parse("# Hello", {});
    h[0].tag = "svg";
    expect(renderSimpleDocument(h)).toBeNull();
  });
});
