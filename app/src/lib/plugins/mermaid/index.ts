import type { PostRenderContext, ViewerPlugin } from "../types";

/**
 * Mermaid図のレンダリングプラグイン。
 * fenceでは同期的にプレースホルダーを返すだけにし、実際のSVG生成は
 * DOM挿入後に post.ts が遅延実行する（二段構え）。
 */
const mermaidPlugin: ViewerPlugin = {
  name: "mermaid",
  version: "1.0.0",
  engine: { displayName: "Mermaid", packageName: "mermaid" },
  displayName: { ja: "Mermaid", en: "Mermaid" },
  description: { ja: "図・フローチャート", en: "Diagrams & flowcharts" },
  defaultEnabled: true,

  fence: {
    languages: ["mermaid"],
    render(code: string): string {
      const encoded = encodeURIComponent(code);
      return `<div class="viewer-plugin viewer-plugin--mermaid mermaid-pending" data-viewer-plugin="mermaid" data-code="${encoded}"></div>\n`;
    },
  },

  postRender(container: HTMLElement, context: PostRenderContext): () => void {
    if (!container.querySelector(".mermaid-pending")) return () => {};
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void import("./post")
      .then(({ setupLazyMermaid }) => {
        if (!disposed)
          cleanup = setupLazyMermaid(
            container,
            context.locale,
            context.externalImagesAllowed,
            context.onExternalImagesBlocked,
            context.blockLocalResources,
            context.mermaidLayout
          );
      })
      .catch((error) => console.warn("Mermaid post-render unavailable", error));
    return () => {
      disposed = true;
      cleanup?.();
    };
  },

  async beforePrint(container: HTMLElement, context: PostRenderContext): Promise<void> {
    if (!container.querySelector(".mermaid-pending, .mermaid-processing")) return;
    const { renderAllPending } = await import("./bulk");
    await renderAllPending(
      container,
      context.locale,
      context.externalImagesAllowed,
      context.onExternalImagesBlocked,
      context.blockLocalResources,
      context.mermaidLayout,
      context.isPrintCurrent
    );
  },
};

export default mermaidPlugin;
