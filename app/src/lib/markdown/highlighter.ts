import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import getWasm from "shiki/wasm";

export const HIGHLIGHT_THEME_LOADERS = {
  "dark-plus": () => import("@shikijs/themes/dark-plus"),
  "light-plus": () => import("@shikijs/themes/light-plus"),
  "github-dark": () => import("@shikijs/themes/github-dark"),
  "github-light": () => import("@shikijs/themes/github-light"),
  dracula: () => import("@shikijs/themes/dracula"),
  nord: () => import("@shikijs/themes/nord"),
  "one-dark-pro": () => import("@shikijs/themes/one-dark-pro"),
  "github-dark-high-contrast": () => import("@shikijs/themes/github-dark-high-contrast"),
  "github-light-high-contrast": () => import("@shikijs/themes/github-light-high-contrast"),
};
// （createHighlighterのlangs指定はビルド時ではなく実行時のフィルタでしかない）。
// 使う言語だけをビルドに含めるため、shiki/core + 言語ごとの個別importで構成する
// （fine-grained bundle）。
const HIGHLIGHT_LANG_LOADERS = {
  typescript: () => import("@shikijs/langs/typescript"),
  javascript: () => import("@shikijs/langs/javascript"),
  tsx: () => import("@shikijs/langs/tsx"),
  jsx: () => import("@shikijs/langs/jsx"),
  svelte: () => import("@shikijs/langs/svelte"),
  rust: () => import("@shikijs/langs/rust"),
  go: () => import("@shikijs/langs/go"),
  python: () => import("@shikijs/langs/python"),
  java: () => import("@shikijs/langs/java"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  bash: () => import("@shikijs/langs/bash"),
  sh: () => import("@shikijs/langs/sh"),
  powershell: () => import("@shikijs/langs/powershell"),
  json: () => import("@shikijs/langs/json"),
  yaml: () => import("@shikijs/langs/yaml"),
  toml: () => import("@shikijs/langs/toml"),
  xml: () => import("@shikijs/langs/xml"),
  html: () => import("@shikijs/langs/html"),
  css: () => import("@shikijs/langs/css"),
  scss: () => import("@shikijs/langs/scss"),
  sql: () => import("@shikijs/langs/sql"),
  markdown: () => import("@shikijs/langs/markdown"),
  diff: () => import("@shikijs/langs/diff"),
  mermaid: () => import("@shikijs/langs/mermaid"),
  cobol: () => import("@shikijs/langs/cobol"),
  dockerfile: () => import("@shikijs/langs/dockerfile"),
  dotenv: () => import("@shikijs/langs/dotenv"),
  "git-commit": () => import("@shikijs/langs/git-commit"),
  "git-rebase": () => import("@shikijs/langs/git-rebase"),
  graphql: () => import("@shikijs/langs/graphql"),
  http: () => import("@shikijs/langs/http"),
  ini: () => import("@shikijs/langs/ini"),
  kotlin: () => import("@shikijs/langs/kotlin"),
  groovy: () => import("@shikijs/langs/groovy"),
  latex: () => import("@shikijs/langs/latex"),
  log: () => import("@shikijs/langs/log"),
} as const;

type Language = keyof typeof HIGHLIGHT_LANG_LOADERS;
type Theme = keyof typeof HIGHLIGHT_THEME_LOADERS;

let highlighterPromise: Promise<HighlighterCore> | null = null;

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      engine: createOnigurumaEngine(getWasm),
      themes: [],
      langs: [],
    }).catch((error) => {
      highlighterPromise = null;
      throw error;
    });
  }
  return highlighterPromise;
}

function isSupportedLanguage(lang: string): lang is Language {
  return Object.hasOwn(HIGHLIGHT_LANG_LOADERS, lang);
}

export async function prepareHighlighter(languages: Set<string>, codeTheme: string) {
  const theme = Object.hasOwn(HIGHLIGHT_THEME_LOADERS, codeTheme)
    ? (codeTheme as Theme)
    : "dark-plus";
  const highlighter = getHighlighter();
  // 初回は本体・テーマ・必要な文法の取得を並行する。別ペインと競合しても登録は一度だけ。
  const loadTheme = async () => {
    const [core, data] = await Promise.all([highlighter, HIGHLIGHT_THEME_LOADERS[theme]()]);
    if (!core.getLoadedThemes().includes(theme)) core.loadThemeSync(data.default);
  };
  const loadLanguage = async (lang: Language) => {
    const [core, data] = await Promise.all([highlighter, HIGHLIGHT_LANG_LOADERS[lang]()]);
    if (!core.getLoadedLanguages().includes(lang)) core.loadLanguageSync(data.default);
  };
  const [core] = await Promise.all([
    highlighter,
    loadTheme(),
    ...[...languages].filter(isSupportedLanguage).map(loadLanguage),
  ]);
  return (code: string, lang: string) =>
    core.codeToHtml(code, { lang: isSupportedLanguage(lang) ? lang : "text", theme });
}
