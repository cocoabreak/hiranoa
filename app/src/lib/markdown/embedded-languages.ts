// Shikiが任意の埋め込み文法を使うコード例。前に開いた文書で着色結果が変わらないように、
// 例の中で指定された言語を拾う。実際のimportはhighlighter側の対応言語に限る。
// @shikijs/langs/markdown の fenced_code_block_* が参照する文法の別名。
// R・正規表現はそれぞれの文法を同梱する既存のローダーを使う。
const aliases = new Map<string, string>();
for (const [language, names] of Object.entries({
  html: "htm shtml xhtml inc tmpl tpl php php3 php4 php5 phpt phtml aw ctp",
  c: "h",
  cpp: "c++ cxx regexp",
  csharp: "cs c#",
  css: "css.erb",
  diff: "patch rej",
  "git-commit": "commit_editmsg merge_msg",
  "git-rebase": "git-rebase-todo",
  go: "golang",
  groovy: "gvy",
  ini: "conf",
  java: "bsh",
  javascript: "js jsx es6 mjs cjs dataviewjs",
  json: "json5 sublime-settings sublime-menu sublime-keymap sublime-mousemap sublime-theme sublime-build sublime-project sublime-completions",
  latex: "tex r s rprofile",
  markdown: "md",
  powershell: "ps1 psm1 psd1 pwsh",
  python: "py py3 rpy pyw cpy sconstruct sconscript gyp gypi re",
  rust: "rs",
  bash: "shell sh zsh bashrc bash_profile bash_login profile bash_logout .textmate_init",
  sql: "ddl dml",
  typescript: "ts",
  xml: "xsd tld jsp pt cpt dtml rss opml",
  yaml: "yml",
})) {
  for (const name of names.split(" ")) aliases.set(name, language);
}

export function collectEmbeddedLanguages(languages: Set<string>, lang: string, code: string) {
  let hasLatex = lang === "latex";
  if (lang === "svelte") {
    if (/\blang\s*=\s*["']?scss\b/i.test(code)) languages.add("scss");
    if (!code.includes("@component")) return;
    languages.add("markdown");
  }
  if (lang === "markdown" || lang === "svelte") {
    if (/^---\s*$/m.test(code)) languages.add("yaml");
    for (const match of code.matchAll(/(?<![`~])(?:`{3,}|~{3,})[ \t]*(?:\{\.)?([\w.+#-]+)/g)) {
      const name = match[1].toLowerCase();
      const nested = aliases.get(name) ?? name;
      languages.add(nested);
      if (nested === "latex") hasLatex = true;
    }
  }
  if (hasLatex) {
    for (const match of code.matchAll(
      /\\(?:begin\{(?:minted|lstlisting|pyglist)\}|mintinline|mint)(?:\[[^[\]\r\n]*\])?\{(\w+)\}/g
    )) {
      const name = match[1].toLowerCase();
      languages.add(aliases.get(name) ?? name);
    }
    if (/\\(?:begin\{(?:py|sympy|sage)|py\b)/.test(code)) languages.add("python");
  }
}
