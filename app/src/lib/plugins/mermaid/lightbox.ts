import "./screen.css";
import { createExpandButton } from "$lib/markdown/image-lightbox-trigger";
import { namespaceGeneratedSvg } from "$lib/markdown/view-svg";
import { lightboxStore } from "$lib/stores/lightbox.svelte";

// 複製の外にある説明や、同名で一意に解決できない参照は残さない。
function restrictDescriptions(svg: SVGSVGElement) {
  const ids = new Map<string, Element | null>();
  for (const el of [svg, ...svg.querySelectorAll("[id]")]) {
    if (el.id) ids.set(el.id, ids.has(el.id) ? null : el);
  }
  for (const el of [svg, ...svg.querySelectorAll("[aria-labelledby], [aria-describedby]")]) {
    for (const attr of ["aria-labelledby", "aria-describedby"]) {
      const value = el.getAttribute(attr);
      if (value === null) continue;
      const local = value.split(/\s+/).filter((id) => ids.get(id)?.matches("title, desc"));
      if (local.length) el.setAttribute(attr, local.join(" "));
      else el.removeAttribute(attr);
    }
  }
}

function presentationCopy(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const link of copy.querySelectorAll("a, area")) {
    link.removeAttribute("href");
    link.removeAttribute("xlink:href");
    link.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
  }
  for (const el of [
    copy,
    ...copy.querySelectorAll("[tabindex], [focusable], [contenteditable], [autofocus]"),
  ]) {
    for (const attr of ["tabindex", "focusable", "contenteditable", "autofocus"])
      el.removeAttribute(attr);
  }
  for (const control of copy.querySelectorAll("button, input, select, textarea"))
    control.setAttribute("disabled", "");
  restrictDescriptions(copy);
  const wrapper = document.createElement("div");
  wrapper.append(copy);
  namespaceGeneratedSvg(wrapper, "lightbox", wrapper);
  return copy;
}

export function setupMermaidView(
  mermaidEl: HTMLElement,
  defaultTheme: boolean,
  root: HTMLElement
): void {
  const svg = mermaidEl.querySelector<SVGSVGElement>(":scope > svg");
  if (!svg) return;
  // Keep screen-specific styling outside the SVG that is serialized for export.
  const screen = defaultTheme ? "mermaid" : "mermaid-custom";
  mermaidEl.dataset.hiranoaScreen = screen;
  mermaidEl.appendChild(
    createExpandButton("diagram", (button) => {
      lightboxStore.show({ type: "svg", svg: presentationCopy(svg), screen }, root, button);
    })
  );
}
