import "./screen.css";
import { createExpandButton } from "$lib/markdown/image-lightbox-trigger";
import { PREVIEW_LINK_SELECTOR } from "$lib/markdown/preview-links";
import { lightboxStore } from "$lib/stores/lightbox.svelte";

export function setupMermaidView(mermaidEl: HTMLElement, defaultTheme: boolean): void {
  const svg = mermaidEl.querySelector<SVGSVGElement>(":scope > svg");
  if (!svg) return;
  // Keep screen-specific styling outside the SVG that is serialized for export.
  const screen = defaultTheme ? "mermaid" : "mermaid-custom";
  mermaidEl.dataset.hiranoaScreen = screen;
  mermaidEl.appendChild(
    createExpandButton(() => {
      const display = svg.cloneNode(true) as SVGSVGElement;
      // Remove link destinations before inserting the copy into the lightbox.
      for (const link of display.querySelectorAll(PREVIEW_LINK_SELECTOR)) {
        link.removeAttribute("href");
        link.removeAttribute("xlink:href");
        link.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
        link.removeAttribute("tabindex");
      }
      lightboxStore.openSvg(display.outerHTML, svg, screen);
    })
  );
}
