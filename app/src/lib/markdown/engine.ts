import MarkdownIt, {
  type MarkdownIt as MarkdownItInstance,
  type Env,
  type Token,
} from "markdown-it";
// @ts-expect-error: no bundled types
import taskLists from "markdown-it-task-lists";
import { full as emojiPlugin } from "markdown-it-emoji";
import { markdownPlugins, type ViewerPlugin } from "$lib/plugins";
import { sanitizeHtml } from "./sanitize";
import { LONG_DOCUMENT_LENGTH, renderSimpleDocument } from "./long-document";
import { extractFrontmatter } from "./frontmatter";
import { collectEmbeddedLanguages } from "./embedded-languages";
import { ensureKatexStyles, hasKatexMarkup } from "$lib/styles/katex";

export interface RenderOptions {
  /** プラグインname→有効フラグ（settings.renderers） */
  renderers: Record<string, boolean>;
  codeTheme: string;
  showLineNumbers: boolean;
}

export interface RenderResult {
  html: string;
  /** Only fixed structural tags, escaped text and validated links. */
  simple?: true;
  frontmatter: Record<string, unknown> | null;
}

interface RenderEnv extends Env {
  pluginHtml: Map<Token, string>;
  highlight?: (code: string, lang: string) => string;
  showLineNumbers: boolean;
}

const mdCache = new Map<string, Promise<MarkdownItInstance>>();

function getMarkdownIt(plugins: ViewerPlugin[]): Promise<MarkdownItInstance> {
  const signature = plugins.map((p) => p.name).join(",");
  const cached = mdCache.get(signature);
  if (cached) return cached;

  const pending = buildMarkdownIt(plugins, signature).catch((error) => {
    mdCache.delete(signature);
    throw error;
  });
  mdCache.set(signature, pending);
  return pending;
}

async function buildMarkdownIt(
  plugins: ViewerPlugin[],
  signature: string
): Promise<MarkdownItInstance> {
  const md = new MarkdownIt({
    html: true, // ローカルファイルビューワーのため生HTMLを許可
    linkify: true,
    breaks: false,
  });
  // linkify-it 6で変更された既定値に依存せず、従来の裸のドメイン・メール検出を維持する。
  md.linkify.set({ fuzzyLink: true, fuzzyEmail: true, fuzzyIP: false });

  // タスクリスト（GFM）
  md.use(taskLists, { enabled: true, label: true });

  // 絵文字ショートコード（GitHub gemoji形式 :trophy: など）
  md.use(emojiPlugin);

  // 有効なプラグインの構文拡張（KaTeX等）を適用する。
  // 1プラグインの失敗で本文レンダリング全体を落とさないため、例外は握って続行する
  for (const plugin of plugins) {
    if (!plugin.extendMarkdownIt) continue;
    try {
      await plugin.extendMarkdownIt(md);
    } catch (e) {
      // 一時的な読み込み失敗で、拡張を欠いたパーサーを使い続けない。
      mdCache.delete(signature);
      console.warn(`plugin extendMarkdownIt error (${plugin.name}):`, e);
    }
  }

  // 行番号をDOM要素に埋め込むプラグイン
  md.core.ruler.push("source_line", (state) => {
    state.tokens.forEach((token) => {
      if (token.map && token.type !== "inline" && token.type !== "text") {
        // token.map[0] は0始まりの開始行番号なので、+1して1始まりにする
        token.attrSet("data-source-line", String(token.map[0] + 1));
      }
    });
  });

  // 各ペインのテーマやプラグイン出力はパーサーと共有せず、文書ごとのenvから読む。
  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const { pluginHtml, highlight, showLineNumbers } = env as RenderEnv;
    const html = pluginHtml.get(token);
    if (html !== undefined) return html;

    // A fenced block starts with a delimiter. Its first visible line is the next one.
    const sourceLine = token.map ? ' data-source-line="' + (token.map[0] + 2) + '"' : "";
    if (highlight) {
      const lang = fenceLanguage(token);
      try {
        const code = highlight(token.content, lang).replace("<pre", "<pre" + sourceLine);
        return showLineNumbers ? code.replace('class="shiki', 'class="shiki line-numbers') : code;
      } catch (e) {
        console.warn(`shiki highlight error (lang=${lang}):`, e);
      }
    }
    return `<pre${sourceLine}><code>${md.utils.escapeHtml(token.content)}</code></pre>\n`;
  };
  return md;
}

function fenceLanguage(token: Token): string {
  return token.info.trim().split(/\s+/, 1)[0].toLowerCase();
}

// プラグインが引き受けたブロックはShikiの対象から外す。失敗時は通常のコードとして扱う。
function collectLanguages(tokens: Token[], plugins: ViewerPlugin[], env: RenderEnv) {
  const fenceByLang = new Map<string, ViewerPlugin>();
  for (const plugin of plugins) {
    for (const lang of plugin.fence?.languages ?? []) fenceByLang.set(lang.toLowerCase(), plugin);
  }

  const languages = new Set<string>();
  for (const token of tokens) {
    if (token.type !== "fence") continue;
    const lang = fenceLanguage(token);
    const plugin = fenceByLang.get(lang);
    if (plugin?.fence) {
      try {
        env.pluginHtml.set(token, plugin.fence.render(token.content, lang));
        continue;
      } catch (e) {
        console.warn(`plugin fence error (${plugin.name}, lang=${lang}):`, e);
      }
    }
    languages.add(lang);
    collectEmbeddedLanguages(languages, lang, token.content);
  }
  return languages;
}

export function createMarkdownRenderSession() {
  let currentRenderVersion = 0;
  function cancel() {
    currentRenderVersion++;
  }
  async function render(raw: string, options: RenderOptions): Promise<RenderResult> {
    // このレンダリングのバージョン番号を取得
    const version = ++currentRenderVersion;

    const { data: frontmatter, content } = extractFrontmatter(raw);
    const plugins = markdownPlugins(content, options.renderers);
    const md = await getMarkdownIt(plugins);
    // イベントループを解放してから同期レンダリングを実行
    // （大きいファイルで render() が長時間ブロックする前に UI を更新させる）
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    if (version !== currentRenderVersion) {
      return { html: "", frontmatter: null };
    }

    try {
      const env: RenderEnv = { pluginHtml: new Map(), showLineNumbers: options.showLineNumbers };
      const tokens = md.parse(content, env);
      // Only the closed, resource-free token set in long-document.ts avoids
      // parsing the entire HTML twice. Raw HTML, resources, and custom renderers
      // still require the normal sanitization and external-image policy below.
      if (content.length >= LONG_DOCUMENT_LENGTH) {
        const html = renderSimpleDocument(tokens);
        if (html !== null) return { html, frontmatter, simple: true };
      }
      const languages = collectLanguages(tokens, plugins, env);
      if (languages.size > 0) {
        try {
          const { prepareHighlighter } = await import("./highlighter");
          if (version !== currentRenderVersion) return { html: "", frontmatter: null };
          env.highlight = await prepareHighlighter(languages, options.codeTheme);
        } catch (error) {
          console.warn("shiki initialization error:", error);
        }
        if (version !== currentRenderVersion) return { html: "", frontmatter: null };
      }
      const html = sanitizeHtml(md.renderer.render(tokens, md.options, env));
      if (hasKatexMarkup(html)) {
        await ensureKatexStyles();
        if (version !== currentRenderVersion) return { html: "", frontmatter: null };
      }
      return { html, frontmatter };
    } catch (e) {
      console.error("markdown-it render error:", e);
      throw e;
    }
  }

  return { render, cancel };
}
const defaultRenderSession = createMarkdownRenderSession();
export const renderMarkdown = defaultRenderSession.render;
export const cancelMarkdownRender = defaultRenderSession.cancel;
