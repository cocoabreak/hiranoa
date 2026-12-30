import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message: vi.fn() }));
vi.mock("$lib/local-fonts/local-fonts.svelte", () => ({ waitForLocalFonts: async () => {} }));
vi.mock("$lib/plugins/mermaid/renderer", () => ({ renderMermaid: vi.fn() }));
vi.mock("$lib/plugins/mermaid/restricted", () => ({
  getRestrictedRenderer: async () => async () => ({
    svg: "<svg><text>受付</text></svg>",
    defaultTheme: true,
  }),
}));

import { invoke } from "@tauri-apps/api/core";
import { tabStore } from "$lib/stores/tab.svelte";
import { createMarkdownRenderSession } from "$lib/markdown/engine";
import { renderMermaid } from "$lib/plugins/mermaid/renderer";
import { settingsStore, type ExternalImagePolicy } from "$lib/stores/settings.svelte";
import {
  approveExternalImagesForDocument,
  clearExternalImageApprovals,
} from "$lib/stores/external-image-permission";
import {
  MAX_PNG_DIMENSION,
  printDocument,
  saveAsHtml,
  saveAsSvg,
  validatePngDimensions,
} from "./export-actions";

const mockedInvoke = vi.mocked(invoke);

beforeEach(() => {
  mockedInvoke.mockReset();
  mockedInvoke.mockResolvedValue(true);
  settingsStore.setExternalImagePolicy("ask");
  clearExternalImageApprovals();
});

describe("native export commands", () => {
  it("本文の行間・文字間隔・幅を変えても出力するHTMLは変わらない", async () => {
    const previous = settingsStore.settings.readingLayout;
    const exportHtml = async () => {
      const { html } = await createMarkdownRenderSession().render(
        "# 例\n\n本文と **強調**。",
        settingsStore.settings
      );
      await saveAsHtml({ title: "例", path: "example.md" }, html);
      return (mockedInvoke.mock.calls.at(-1)?.[1] as { contents: string }).contents;
    };
    try {
      const before = await exportHtml();
      expect(before).toContain("<strong>強調</strong>");
      settingsStore.setReadingLayout({ lineHeight: 2.1, letterSpacing: 0.12, maxWidth: 640 });
      expect(await exportHtml()).toBe(before);
    } finally {
      settingsStore.setReadingLayout(previous);
    }
  });

  it.each(["tab", "layout"])("印刷準備中に対象を変更したら印刷を中止する (%s)", async (change) => {
    const container = document.createElement("main");
    const pending = '<div class="mermaid-pending" data-code="graph%20LR%3B%20A--%3EB"></div>';
    container.innerHTML = pending;
    document.body.append(container);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const a = { id: "print-a", path: "a.md", title: "A" };
    const b = { id: "print-b", path: "b.md", title: "B" };
    try {
      approveExternalImagesForDocument(a.path);
      tabStore.addOrActivate(a);
      vi.mocked(renderMermaid).mockClear();
      const printing = printDocument(container);
      if (change === "tab") {
        tabStore.addOrActivate(b);
        container.innerHTML = pending;
      } else {
        tabStore.updateTab(a.id, { mermaidLayout: "dagre" });
      }
      await printing;
      expect(container.firstElementChild).toHaveClass("mermaid-pending");
      expect(renderMermaid).not.toHaveBeenCalled();
      expect(print).not.toHaveBeenCalled();
    } finally {
      print.mockRestore();
      container.remove();
      tabStore.close(a.id);
      tabStore.close(b.id);
    }
  });
  it("保存する HTML には保留中の図を静的 SVG として含め、外部画像制限を保つ", async () => {
    const diagram = (code: string) =>
      `<div class="mermaid-pending" data-code="${encodeURIComponent(code)}"></div>`;
    await saveAsHtml(
      { title: "図", path: "notes.md" },
      diagram("flowchart LR; A[受付]") +
        diagram('flowchart LR; A@{ img: "https://example.invalid/logo.png" }')
    );
    const { contents } = mockedInvoke.mock.calls[0][1] as { contents: string };
    const html = new DOMParser().parseFromString(contents, "text/html");
    expect(html.querySelector(".mermaid-rendered > svg")?.textContent).toBe("受付");
    expect(html.querySelector(".mermaid-blocked")).toBeTruthy();
    expect(
      html.querySelector("script, .mermaid-pending, .lightbox-trigger-button, svg image")
    ).toBeNull();
  });

  it("HTML 出力にはコード・図・画像・表を残し、画面の操作部とフォーカス表示を含めない", async () => {
    const raw = [
      "```typescript\nconst value = 7;\n```",
      "```mermaid\nflowchart LR\nA --> B\n```",
      "![本](book.png)",
      '<table><caption>朝の記録表</caption><thead><tr><th id="early">時刻</th><th id="photo">写真</th></tr></thead>' +
        '<tr><td>06:10</td><td headers="early photo">LAKE0614A0217</td></tr></table>',
    ].join("\n\n");
    const { html } = await createMarkdownRenderSession().render(raw, settingsStore.settings);
    await saveAsHtml({ title: "文書", path: "notes.md" }, html);
    const { contents } = mockedInvoke.mock.calls.find(
      ([name]) => name === "save_text_export"
    )![1] as {
      contents: string;
    };
    const saved = new DOMParser().parseFromString(contents, "text/html");
    expect(saved.querySelector("pre code")?.textContent).toContain("const value = 7;");
    expect(saved.querySelector(".mermaid-rendered svg")).not.toBeNull();
    expect(saved.querySelector("img")?.getAttribute("alt")).toBe("本");
    expect(saved.querySelector("table caption")?.textContent).toBe("朝の記録表");
    expect(saved.querySelectorAll("table thead")).toHaveLength(1);
    expect(saved.querySelector("thead")?.getAttribute("style")).toBeNull();
    expect([...saved.querySelectorAll("th")].map((cell) => cell.id)).toEqual(["early", "photo"]);
    expect(saved.querySelector('td[headers="early photo"]')?.textContent).toBe("LAKE0614A0217");
    expect(saved.querySelector(".table-scroll-area,.table-scroll-bar")).toBeNull();
    expect(saved.querySelector("button, .pane-label, .pane-active, .active-tab")).toBeNull();
    expect(contents).not.toContain(":focus-visible");
    expect(contents).not.toContain("data-hiranoa-screen");
    expect(contents).not.toContain("#738d87");
  });

  it.each(["github-dark-high-contrast", "github-light-high-contrast"])(
    "HTML 保存で %s の背景と構文色を保ち、コードを文字列として出力する",
    async (codeTheme) => {
      const code = '<img alt="写真" src="photo.jpg">';
      const { html } = await createMarkdownRenderSession().render(`~~~html\n${code}\n~~~`, {
        ...settingsStore.settings,
        codeTheme,
        showLineNumbers: true,
      });
      const initial = settingsStore.settings.showLineNumbers;
      if (!initial) settingsStore.toggleLineNumbers();
      try {
        await saveAsHtml({ title: "作例", path: "example.md" }, html);
      } finally {
        if (!initial) settingsStore.toggleLineNumbers();
      }
      const { contents } = mockedInvoke.mock.calls[0][1] as { contents: string };
      const parser = new DOMParser();
      const original = parser.parseFromString(html, "text/html").querySelector("pre");
      const saved = parser.parseFromString(contents, "text/html");
      const block = saved.querySelector(`pre.shiki.${codeTheme}`);
      expect(block?.textContent?.trim()).toBe(code);
      expect(saved.querySelector("img, .code-copy-button")).toBeNull();
      expect(block?.getAttribute("style")).toContain("background-color");
      expect(block?.querySelector(".line span[style*='color']")).not.toBeNull();
      expect(block?.outerHTML).toBe(original?.outerHTML);
    }
  );

  it("同じ描画結果から保存するときも最新の行番号だけを反映する", async () => {
    const html =
      '<pre class="shiki dark-plus" data-source-line="2"><code>word</code></pre><pre>plain</pre>';
    const initial = settingsStore.settings.showLineNumbers;
    try {
      for (const enabled of [true, false]) {
        if (settingsStore.settings.showLineNumbers !== enabled) settingsStore.toggleLineNumbers();
        await saveAsHtml({ title: "作例", path: "example.md" }, html);
        const { contents } = mockedInvoke.mock.calls.at(-1)![1] as { contents: string };
        const doc = new DOMParser().parseFromString(contents, "text/html");
        expect(doc.querySelector("pre.shiki")?.classList.contains("line-numbers")).toBe(enabled);
        expect(doc.querySelector("pre.shiki")?.textContent).toBe("word");
        expect(doc.querySelector("pre:last-child")?.hasAttribute("class")).toBe(false);
      }
    } finally {
      if (settingsStore.settings.showLineNumbers !== initial) settingsStore.toggleLineNumbers();
    }
  });

  it("一括描画の上限を超えた図はソースのまま保存する", async () => {
    const diagram = '<div class="mermaid-pending" data-code="graph%20LR%3B%20A--%3EB"></div>';
    await saveAsHtml({ title: "図", path: "notes.md" }, diagram.repeat(101));
    const { contents } = mockedInvoke.mock.calls[0][1] as { contents: string };
    const html = new DOMParser().parseFromString(contents, "text/html");
    expect(html.querySelectorAll(".mermaid-rendered > svg")).toHaveLength(100);
    expect(html.querySelector("pre")?.textContent).toBe("graph LR; A-->B");
    expect(html.querySelector(".mermaid-pending")).toBeNull();
  });

  it("保存中に画像の許可を取り消したら、残りの図にも制限を適用する", async () => {
    settingsStore.setExternalImagePolicy("allow");
    vi.mocked(renderMermaid).mockImplementation(async () => {
      settingsStore.setExternalImagePolicy("block");
      return { svg: "<svg></svg>", defaultTheme: true };
    });
    const code = encodeURIComponent('flowchart LR; A@{ img: "https://example.invalid/logo.png" }');
    const diagram = `<div class="mermaid-pending" data-code="${code}"></div>`;
    await saveAsHtml({ title: "図", path: "notes.md" }, diagram.repeat(3));
    const { contents } = mockedInvoke.mock.calls[0][1] as { contents: string };
    const html = new DOMParser().parseFromString(contents, "text/html");
    expect(renderMermaid).toHaveBeenCalledTimes(2);
    expect(html.querySelectorAll(".mermaid-blocked")).toHaveLength(1);
    expect(html.querySelector("meta[http-equiv]")?.getAttribute("content")).toContain(
      "img-src data:;"
    );
  });

  it("HTML内容だけをRustへ渡し、保存先パスをWebViewで扱わない", async () => {
    await saveAsHtml(
      { title: '</title><script>alert("x")</script>', path: "notes.md" },
      "<h1>safe</h1>"
    );

    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(mockedInvoke).toHaveBeenCalledWith("save_text_export", {
      format: "html",
      suggestedName: '</title><script>alert("x")</script>',
      contents: expect.stringContaining(
        "<title>&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</title>"
      ),
    });
    const contents = (mockedInvoke.mock.calls[0][1] as Record<string, unknown>).contents as string;
    expect(contents).not.toContain("Hiranoa Local");
    expect(contents).not.toContain("local-fonts");
    expect(contents).toContain(".markdown-body .callout");
    expect(contents).toContain("details.callout:not([open]) > :not(summary)");
  });

  it.each<[ExternalImagePolicy, string, string]>([
    ["block", "approved.md", "data:"],
    ["ask", "approved.md", "data: https:"],
    ["ask", "another.md", "data:"],
    ["allow", "another.md", "data: https:"],
  ])("uses %s for %s when saving HTML", async (policy, path, expectedSources) => {
    settingsStore.setExternalImagePolicy(policy);
    approveExternalImagesForDocument("approved.md");
    await saveAsHtml({ title: "Notes", path }, "<h1>Notes</h1>");

    const { contents } = mockedInvoke.mock.calls[0][1] as { contents: string };
    const html = new DOMParser().parseFromString(contents, "text/html");
    const csp = html.querySelector('meta[http-equiv="Content-Security-Policy"]');
    expect(csp?.getAttribute("content")?.split("; ")).toEqual([
      "default-src 'none'",
      `img-src ${expectedSources}`,
      "media-src 'none'",
      "style-src 'unsafe-inline'",
      "base-uri 'none'",
      "form-action 'none'",
    ]);
    expect(csp?.nextElementSibling?.getAttribute("name")).toBe("viewport");
    expect(html.querySelector("h1")?.id).toBe("notes");
  });

  it("retains image and document markup while disabling media sources and resource hints", async () => {
    const image = "https://example.invalid/image.png";
    const media = "https://example.invalid/sample.mp4";
    await saveAsHtml(
      { title: "Notes", path: "notes.md" },
      `<link rel="preload" as="video" href="${media}">` +
        `<video src="${media}" poster="${image}"><source src="${media}"></video>` +
        `<picture><source srcset="${image}"><img src="${image}" alt="Sample"></picture>` +
        `<a href="#notes" style="color: red" ping="${media}">Jump</a><h1>Notes</h1>`
    );

    const { contents } = mockedInvoke.mock.calls[0][1] as { contents: string };
    const html = new DOMParser().parseFromString(contents, "text/html");
    expect(html.querySelector("link, video[src], video source, [ping]")).toBeNull();
    expect(html.querySelector("video")?.getAttribute("poster")).toBe(image);
    expect(html.querySelector("picture source")?.getAttribute("srcset")).toBe(image);
    expect(html.querySelector("a")?.getAttribute("href")).toBe("#notes");
    expect(html.querySelector("a")?.style.color).toBe("red");
  });

  it("SVGをネイティブ保存コマンドへ渡す", async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");

    await saveAsSvg(svg, "diagram");

    expect(mockedInvoke).toHaveBeenCalledWith("save_text_export", {
      format: "svg",
      suggestedName: "diagram",
      contents: expect.stringContaining('xmlns="http://www.w3.org/2000/svg"'),
    });
  });

  it("PNG Canvasの次元と総画素数を生成前に制限する", () => {
    expect(() => validatePngDimensions(1, 1)).not.toThrow();
    expect(() => validatePngDimensions(MAX_PNG_DIMENSION + 1, 1)).toThrow();
    expect(() => validatePngDimensions(5_001, 5_000)).toThrow();
    expect(() => validatePngDimensions(Number.NaN, 10)).toThrow();
  });
});
