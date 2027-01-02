import { afterEach, describe, expect, it, vi } from "vitest";
import { createMarkdownRenderSession, renderMarkdown } from "./engine";
import * as highlighter from "./highlighter";
import * as mathStyles from "$lib/styles/katex";
import katex from "$lib/plugins/katex";
import { collectEmbeddedLanguages } from "./embedded-languages";

const options = { renderers: {}, codeTheme: "dark-plus", showLineNumbers: false };

describe("文書ごとのレンダラー選択", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("本文に $ が2個ある場合だけKaTeXの構文拡張を準備し、設定の無効化を優先する", async () => {
    const extend = vi.spyOn(katex, "extendMarkdownIt");
    const disabled = { ...options, renderers: { katex: false } };
    await renderMarkdown("---\ntitle: '$x$'\n---\n価格は $100", options);
    await renderMarkdown("数式なし", options);
    expect((await renderMarkdown("$x$", disabled)).html).toContain("$x$");
    expect(extend).not.toHaveBeenCalled();

    expect((await renderMarkdown("$x$", options)).html).toContain('class="katex"');
    expect((await renderMarkdown("$$\nx^2\n$$", options)).html).toContain("katex-block");
    expect((await renderMarkdown("$x$", disabled)).html).not.toContain("katex");
    expect(extend).toHaveBeenCalledTimes(1);
  });

  it("組版は実際に数式がある場合に準備し、埋め込み済みの数式も扱う", async () => {
    const prepare = vi.spyOn(mathStyles, "ensureKatexStyles").mockResolvedValue(undefined);
    await renderMarkdown('katex の説明と `$x$`、`<span class="katex">`', options);
    await renderMarkdown("$x$", { ...options, renderers: { katex: false } });
    expect(prepare).not.toHaveBeenCalled();
    const { html } = await renderMarkdown("$x$", options);
    expect(html).toContain("<math");
    expect(prepare).toHaveBeenCalledOnce();
    await renderMarkdown("<span class='embedded katex'>x</span>", options);
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it("数式スタイルを待つ間に取り消された文書を表示しない", async () => {
    const session = createMarkdownRenderSession();
    vi.spyOn(mathStyles, "ensureKatexStyles").mockImplementationOnce(async () => {
      session.cancel();
    });
    expect((await session.render("$x$", options)).html).toBe("");
    expect((await session.render("新しい本文", options)).html).toContain("新しい本文");
  });

  it("文章・インラインコード・有効なMermaidだけならShikiを準備しない", async () => {
    const prepare = vi.spyOn(highlighter, "prepareHighlighter");
    const result = await renderMarkdown("`code`\n\n~~~mermaid\ngraph LR\nA-->B\n~~~", options);
    expect(result.html).toContain("mermaid-pending");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("高コントラストテーマはコードブロックで選択したものだけ読み込む", async () => {
    const loaders = highlighter.HIGHLIGHT_THEME_LOADERS;
    const dark = vi.spyOn(loaders, "github-dark-high-contrast");
    const light = vi.spyOn(loaders, "github-light-high-contrast");
    const code = '~~~typescript\nif (gap <= 1) console.log("場所を確認");\n~~~';
    const darkOptions = { ...options, codeTheme: "github-dark-high-contrast" };
    await renderMarkdown("本文のみ", darkOptions);
    await renderMarkdown(code, options);
    expect(dark).not.toHaveBeenCalled();
    expect(light).not.toHaveBeenCalled();

    const result = await renderMarkdown(code, darkOptions);
    expect(result.html).toContain('class="shiki github-dark-high-contrast"');
    expect(dark).toHaveBeenCalledTimes(1);
    expect(light).not.toHaveBeenCalled();

    const next = await renderMarkdown(code, {
      ...options,
      codeTheme: "github-light-high-contrast",
      showLineNumbers: true,
    });
    expect(next.html).toContain('class="shiki line-numbers github-light-high-contrast"');
    expect(light).toHaveBeenCalledTimes(1);
    expect(dark).toHaveBeenCalledTimes(1);
  });

  it("事前判定が失敗しても本文と数式の描画を続ける", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(katex, "mayApplyToMarkdown").mockImplementationOnce(() => {
      throw new Error("preflight failed");
    });
    const { html } = await renderMarkdown("本文 $x$", options);
    expect(html).toContain("本文");
    expect(html).toContain('class="katex"');
  });

  it("Markdownの例に埋め込まれたRustを最初の表示から着色する", async () => {
    const example = "~~~~markdown\n~~~rust\nfn main() { let s = 42; }\n~~~\n~~~~";
    const first = await renderMarkdown(example, options);
    const container = document.createElement("div");
    container.innerHTML = first.html;
    expect(container.querySelectorAll(".line")[1].querySelectorAll("span").length).toBeGreaterThan(
      1
    );
    await renderMarkdown("~~~rust\nfn main() {}\n~~~", options);
    expect((await renderMarkdown(example, options)).html).toBe(first.html);
  });

  it("LaTeXの未完のオプションが後続の例を巻き込まない", () => {
    const languages = new Set<string>();
    collectEmbeddedLanguages(
      languages,
      "latex",
      "\\mint[unfinished\n]{java}\n\\begin{minted}[linenos]{rust}\n\\mintinline{py}{x}"
    );
    expect(languages).toEqual(new Set(["rust", "python"]));
  });

  it("Markdown例のmjs・cjsは両方ともJavaScript文法で着色する", async () => {
    const body = ["mjs", "cjs"].map((lang) => `~~~${lang}\nconst answer = 42;\n~~~`).join("\n");
    const input = `~~~~markdown\n${body}\n~~~~`;
    const first = await renderMarkdown(input, options);
    await renderMarkdown("~~~javascript\nconst x = 1;\n~~~", options);
    expect((await renderMarkdown(input, options)).html).toBe(first.html);
  });

  it("重複する文法をまとめ、ペインごとにテーマと行番号を適用する", async () => {
    const prepare = vi.spyOn(highlighter, "prepareHighlighter");
    const [dark, light] = await Promise.all([
      createMarkdownRenderSession().render(
        "~~~Rust title\nfn main() {}\n~~~\n\n~~~rust\nlet x = 1;\n~~~",
        options
      ),
      createMarkdownRenderSession().render("~~~python\nprint(1)\n~~~", {
        ...options,
        codeTheme: "github-light",
        showLineNumbers: true,
      }),
    ]);
    expect(prepare).toHaveBeenCalledWith(new Set(["rust"]), "dark-plus");
    expect(prepare).toHaveBeenCalledWith(new Set(["python"]), "github-light");
    expect(dark.html.match(/class="shiki dark-plus"/g)).toHaveLength(2);
    expect(light.html).toContain('class="shiki line-numbers github-light"');
    expect(light.html).toContain('style="color:');
  });

  it("Mermaid無効時は通常のコードとして描画し、不明な言語とテーマは安全に代替する", async () => {
    const result = await renderMarkdown(
      "~~~mermaid\ngraph LR\nA-->B\n~~~\n\n~~~constructor\n<img src=x>\n~~~",
      { ...options, renderers: { mermaid: false }, codeTheme: "__proto__" }
    );
    expect(result.html).not.toContain("mermaid-pending");
    expect(result.html.match(/class="shiki dark-plus"/g)).toHaveLength(2);
    expect(result.html).toContain("&lt;img src=x&gt;");
  });

  it("文法を読み込んでいる間にキャンセルされたら色付けも描画もしない", async () => {
    const session = createMarkdownRenderSession();
    const highlight = vi.fn();
    vi.spyOn(highlighter, "prepareHighlighter").mockImplementationOnce(async () => {
      session.cancel();
      return highlight;
    });
    expect((await session.render("~~~rust\nold\n~~~", options)).html).toBe("");
    expect(highlight).not.toHaveBeenCalled();
  });

  it("読み込み失敗時はコードをエスケープし、次の文書で再試行する", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(highlighter, "prepareHighlighter").mockRejectedValueOnce(new Error("load failed"));
    const input = "~~~html\n<img src=x>\n~~~";
    const { html } = await renderMarkdown(input, options);
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toContain("<img");
    expect((await renderMarkdown(input, options)).html).toContain('class="shiki dark-plus"');
  });
});
