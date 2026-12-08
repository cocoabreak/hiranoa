import type { MermaidLayoutPolicy } from "$lib/types";
import type { Locale } from "$lib/i18n/index.svelte";
import { renderOne } from "./post";

const MAX_PRINT_DIAGRAMS = 100;
const PRINT_RENDER_CONCURRENCY = 2;

/**
 * コンテナ内の未レンダリングのMermaid図をすべて即時レンダリングする。
 * 印刷（PDF出力）前に、画面外で遅延中の図が空のまま出力されるのを防ぐために使う。
 */
export async function renderAllPending(
  container: HTMLElement | DocumentFragment,
  locale: Locale,
  externalImagesAllowed: boolean | (() => boolean) = false,
  onExternalImagesBlocked?: (count: number) => void,
  blockLocalResources = false,
  layout?: MermaidLayoutPolicy,
  isCurrent: () => boolean = () => true
): Promise<void> {
  if (!isCurrent()) return;
  const pending = [
    ...container.querySelectorAll<HTMLElement>(".mermaid-pending, .mermaid-processing"),
  ];
  const jobs = pending.slice(0, MAX_PRINT_DIAGRAMS);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (true) {
      const element = jobs[nextIndex++];
      if (!element) return;
      await renderOne(
        element,
        locale,
        externalImagesAllowed,
        onExternalImagesBlocked,
        () => isCurrent() && container.contains(element),
        container instanceof HTMLElement ? container : undefined,
        blockLocalResources,
        layout
      );
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(PRINT_RENDER_CONCURRENCY, jobs.length) }, () => worker())
  );
  if (pending.length > MAX_PRINT_DIAGRAMS) {
    console.warn(
      `Mermaid print rendering was limited to ${MAX_PRINT_DIAGRAMS} of ${pending.length} diagrams`
    );
  }
}

export async function renderForExport(
  content: DocumentFragment,
  locale: Locale,
  imagePermission: () => boolean,
  layout?: MermaidLayoutPolicy
): Promise<void> {
  await renderAllPending(content, locale, imagePermission, undefined, false, layout);
  // An offline HTML file cannot finish diagrams beyond the bulk-render limit.
  for (const pending of content.querySelectorAll<HTMLElement>(".mermaid-pending[data-code]")) {
    const source = content.ownerDocument.createElement("pre");
    const encoded = pending.dataset.code ?? "";
    try {
      source.textContent = decodeURIComponent(encoded);
    } catch {
      source.textContent = encoded;
    }
    pending.replaceWith(source);
  }
}
