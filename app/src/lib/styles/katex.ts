let loading: Promise<void> | undefined;

// サニタイズ済みの HTML には、文書に直接埋め込まれた数式も含まれる。
export function hasKatexMarkup(html: string): boolean {
  return html.includes("katex") && /<[a-zA-Z][^<>]*\sclass="(?:[^"]*\s)?katex[-"\s]/.test(html);
}

/** 本文・履歴・図の初回描画が重なっても、同じ組版を一度だけ準備する。 */
export function ensureKatexStyles(): Promise<void> {
  loading ??= import("./katex.scss?inline")
    .then(({ default: css }) => {
      const style = document.createElement("style");
      style.textContent = css;
      const custom = document.head.querySelector("style#custom-user-css");
      document.head.insertBefore(style, custom);
    })
    .catch((error) => {
      // 本文と MathML を残し、次の数式で再試行する。
      loading = undefined;
      console.warn("KaTeX styles unavailable", error);
    });
  return loading;
}
