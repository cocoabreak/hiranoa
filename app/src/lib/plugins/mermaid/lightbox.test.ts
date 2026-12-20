import { afterEach, expect, it } from "vitest";
import { lightboxStore } from "$lib/stores/lightbox.svelte";
import { setupMermaidView } from "./lightbox";

afterEach(() => {
  lightboxStore.close();
  document.body.replaceChildren();
});

it("拡大用に複製した SVG 以外を説明に使わず、スタイル・コネクタの参照も分ける", () => {
  const root = document.createElement("main");
  root.innerHTML = `<div id="outside">他の説明</div><div class="markdown-body">
    <svg id="diagram" aria-labelledby="outside title" aria-describedby="desc missing" tabindex="0">
    <title id="title">確認</title><desc id="desc">説明</desc>
    <style>#diagram .line {marker-end: url(#arrow)}</style>
    <defs><marker id="arrow"></marker></defs>
    <a xlink:href="#outside" tabindex="1"><text tabindex="0" aria-labelledby="outside">A</text></a>
    <path class="line" marker-end="url(#arrow)"></path>
    </svg></div>`;
  document.body.append(root);
  const container = root.querySelector<HTMLElement>(".markdown-body")!;
  const source = container.querySelector("svg")!.outerHTML;
  setupMermaidView(container, true, root);
  container.querySelector("button")!.click();
  const content = lightboxStore.content;
  if (content?.type !== "svg") throw Error("Expected an enlarged diagram");
  const copy = content.svg;
  expect(copy).toHaveAttribute("aria-labelledby", "lightbox-title");
  expect(copy).toHaveAttribute("aria-describedby", "lightbox-desc");
  expect(copy.querySelector("text")).not.toHaveAttribute("aria-labelledby");
  expect(copy.querySelector("path")).toHaveAttribute("marker-end", "url(#lightbox-arrow)");
  expect(copy.querySelector("style")).toHaveTextContent(
    "#lightbox-diagram .line {marker-end: url(#lightbox-arrow)}"
  );
  expect(copy.querySelector("a")?.attributes.length).toBe(0);
  expect(copy.querySelector("[tabindex]")).toBeNull();
  expect(copy.hasAttribute("tabindex")).toBe(false);
  expect(container.querySelector("svg")!.outerHTML).toBe(source);
  lightboxStore.closeFrom(root);
  expect(lightboxStore.open).toBe(false);
});
