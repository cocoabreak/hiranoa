import type { MermaidLayoutPolicy } from "$lib/types";
import type { Locale } from "$lib/i18n/index.svelte";
import { EXTERNAL_IMAGES_BLOCKED_EVENT } from "$lib/markdown/external-images";
import { ensureKatexStyles, hasKatexMarkup } from "$lib/styles/katex";

// プラグイン自己完結の実行時文言（コアの辞書には載せない）
const MESSAGES = {
  ja: {
    renderFailed: "⚠ Mermaid レンダリング失敗（クリックでコードを表示）",
    resourcesBlocked: "外部リソースを制限しているため、Mermaid 図を表示できません。",
  },
  en: {
    renderFailed: "⚠ Mermaid rendering failed (click to show code)",
    resourcesBlocked: "This Mermaid diagram is hidden while external resources are restricted.",
  },
} satisfies Record<Locale, { renderFailed: string; resourcesBlocked: string }>;

const RENDER_TIMEOUT_MS = 8000;
const activeRenders = new WeakMap<HTMLElement, Promise<void>>();

// Only a div outside an SVG may host the viewer's controls. A document can
// include the same classes on its own SVG, which is serialized when saved.
export function diagramContainers(root: HTMLElement | DocumentFragment, includeProcessing = false) {
  const selector = includeProcessing ? ".mermaid-pending, .mermaid-processing" : ".mermaid-pending";
  return [...root.querySelectorAll(selector)].filter(
    (el): el is HTMLDivElement => el instanceof HTMLDivElement && !el.closest("svg")
  );
}

// A print request may outlive the lazy observer that started a render.
export async function renderOne(...args: Parameters<typeof drawDiagram>): Promise<void> {
  const [element] = args;
  while (element.classList.contains("mermaid-processing")) {
    const active = activeRenders.get(element);
    if (!active) return;
    await active;
  }
  if (!element.classList.contains("mermaid-pending")) return;
  const rendering = drawDiagram(...args);
  activeRenders.set(element, rendering);
  try {
    await rendering;
  } finally {
    if (activeRenders.get(element) === rendering) {
      activeRenders.delete(element);
      element.classList.replace("mermaid-processing", "mermaid-pending");
    }
  }
}

/** 単一のMermaid要素を描画する（タイムアウト付き） */
async function drawDiagram(
  el: HTMLElement,
  locale: Locale,
  externalImagesAllowed: boolean | (() => boolean) = false,
  onExternalImagesBlocked?: (count: number) => void,
  isCurrent: () => boolean = () => true,
  viewRoot?: HTMLElement,
  blockLocalResources = false,
  layout?: MermaidLayoutPolicy
): Promise<void> {
  if (!isCurrent()) return;
  if (!el.classList.contains("mermaid-pending")) return;

  const encoded = el.dataset.code;
  if (!encoded) return;
  let code = encoded;

  el.classList.replace("mermaid-pending", "mermaid-processing");

  const renderId = `mermaid-${crypto.randomUUID()}`;
  const mayLoadImages = () =>
    typeof externalImagesAllowed === "function" ? externalImagesAllowed() : externalImagesAllowed;
  const restricted = !mayLoadImages() || blockLocalResources;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  const blockDiagram = () => {
    if (blockLocalResources)
      throw new Error("Resource references are not supported in history diagrams");
    el.classList.replace("mermaid-processing", "mermaid-blocked");
    el.textContent = MESSAGES[locale].resourcesBlocked;
    if (onExternalImagesBlocked) onExternalImagesBlocked(1);
    else
      el.dispatchEvent(
        new CustomEvent(EXTERNAL_IMAGES_BLOCKED_EVENT, { detail: 1, bubbles: true })
      );
  };
  try {
    code = decodeURIComponent(encoded);
    const resources = restricted ? await import("./resources") : null;
    if (!isCurrent()) return;
    const hasResources = blockLocalResources
      ? resources?.hasDiagramResources(code)
      : resources?.hasExternalImageNode(code);
    if (hasResources) {
      blockDiagram();
      return;
    }
    // 本文の KaTeX が無効でも、図の数式を表示する親画面では組版が必要。
    const delimiter = "$$";
    const opening = code.indexOf(delimiter);
    const mathLabel = opening !== -1 && code.includes(delimiter, opening + delimiter.length);
    if (mathLabel) {
      await ensureKatexStyles();
      if (!isCurrent()) return;
    }
    const render = restricted
      ? await (await import("./restricted")).getRestrictedRenderer()
      : (await import("./renderer")).renderMermaid;
    if (!isCurrent()) return;

    // タイムアウト付きで描画（hangするダイアグラムへの対策）
    const { svg, defaultTheme } = await Promise.race([
      render(
        renderId,
        code,
        layout,
        () => !finished && isCurrent() && (restricted || mayLoadImages())
      ),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`Mermaid render timed out (${RENDER_TIMEOUT_MS}ms)`)),
          RENDER_TIMEOUT_MS
        );
      }),
    ]);

    if (!isCurrent()) return;
    if (resources?.hasSvgResources(svg)) {
      blockDiagram();
      return;
    }
    if (!mathLabel && hasKatexMarkup(svg)) await ensureKatexStyles();
    const scope = viewRoot?.dataset.viewScope;
    const svgTools = scope ? await import("$lib/markdown/view-svg") : null;
    const lightbox = viewRoot ? await import("./lightbox") : null;
    if (!isCurrent()) return;
    el.innerHTML = svg;
    if (svgTools && scope) svgTools.namespaceGeneratedSvg(el, `view-${scope}`, viewRoot);
    el.classList.replace("mermaid-processing", "mermaid-rendered");
    if (viewRoot) lightbox?.setupMermaidView(el, defaultTheme, viewRoot);
  } catch (e) {
    if (!isCurrent()) return;
    if (!restricted && !mayLoadImages()) {
      blockDiagram();
      return;
    }
    console.warn("Mermaid render error:", e);
    el.innerHTML = `
      <details class="mermaid-error-container" style="border:1px solid #f87171;border-radius:4px;padding:0.5rem;margin:0.5rem 0">
        <summary style="cursor:pointer;font-size:0.75rem;color:#f87171">
          ${MESSAGES[locale].renderFailed}
        </summary>
        <pre style="font-size:0.75rem;margin-top:0.5rem;overflow-x:auto"></pre>
      </details>`;
    // Keep the original diagram as text even when its encoding is malformed.
    el.querySelector("pre")!.textContent = code;
    el.classList.replace("mermaid-processing", "mermaid-error-container");
  } finally {
    finished = true;
    clearTimeout(timeout);
    if (!restricted) {
      // The in-document renderer may still be measuring after the timeout.
      document.getElementById(`${renderId}-render-host`)?.remove();
    }
  }
}

/**
 * コンテナ内の .mermaid-pending 要素を遅延レンダリングする。
 * IntersectionObserver でビューポートに近づいた時だけ描画するため、
 * 大量の図があってもUIをブロックしない。
 * @returns クリーンアップ関数
 */
export function setupLazyMermaid(
  container: HTMLElement,
  locale: Locale,
  externalImagesAllowed = false,
  onExternalImagesBlocked?: (count: number) => void,
  blockLocalResources = false,
  layout?: MermaidLayoutPolicy
): () => void {
  const pending = diagramContainers(container);
  if (pending.length === 0) return () => {};

  let disposed = false;
  const started = new Set<HTMLElement>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          observer.unobserve(entry.target);
          // イベントループを解放してからレンダリング
          const timer = setTimeout(() => {
            timers.delete(timer);
            const element = entry.target as HTMLElement;
            if (!element.classList.contains("mermaid-pending")) return;
            started.add(element);
            void renderOne(
              element,
              locale,
              externalImagesAllowed,
              onExternalImagesBlocked,
              () => !disposed && container.contains(entry.target),
              container,
              blockLocalResources,
              layout
            ).finally(() => started.delete(element));
          }, 0);
          timers.add(timer);
        }
      }
    },
    { rootMargin: "300px 0px", threshold: 0 } // 300px手前からプリレンダリング
  );

  pending.forEach((el) => observer.observe(el));

  return () => {
    disposed = true;
    observer.disconnect();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const element of started) {
      if (container.contains(element))
        element.classList.replace("mermaid-processing", "mermaid-pending");
    }
  };
}
