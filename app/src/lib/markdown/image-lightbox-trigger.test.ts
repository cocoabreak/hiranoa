import { afterEach, expect, it, vi } from "vitest";
import { lightboxStore } from "$lib/stores/lightbox.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import { localizeExpandButtons, setupImageLightboxTrigger } from "./image-lightbox-trigger";

afterEach(() => {
  lightboxStore.close();
  document.body.replaceChildren();
});

it("同じ本文の再処理で画像のボタンを重複させず、フォーカスとリンクの操作を保つ", () => {
  const root = document.createElement("div");
  root.className = "markdown-body";
  root.innerHTML = '<a href="notes.md"><img src="book.png" alt="本"></a>';
  document.body.append(root);
  const followLink = vi.fn();
  root.querySelector("a")!.addEventListener("click", followLink);
  const cleanup = setupImageLightboxTrigger(root);
  const button = root.querySelector("button")!;
  button.focus();
  cleanup();
  const close = setupImageLightboxTrigger(root);
  expect(root.querySelectorAll("button")).toHaveLength(1);
  expect(button).toHaveFocus();
  button.click();
  expect(followLink).not.toHaveBeenCalled();
  expect(lightboxStore.content).toMatchObject({ type: "image", alt: "本" });
  close();
  expect(lightboxStore.open).toBe(false);
});

it("本文中に同じクラス名があっても、新しい画像にはボタンを付ける", () => {
  const root = document.createElement("div");
  root.innerHTML = '<span class="lightbox-trigger-wrapper"><img alt="本"></span>';
  const cleanup = setupImageLightboxTrigger(root);
  expect(root.querySelectorAll("button")).toHaveLength(1);
  cleanup();
});

it("実際の起動ボタンだけを翻訳し、同名の本文クラスが入れ子でも破棄時に閉じる", () => {
  const root = document.createElement("main");
  root.innerHTML =
    '<div class="markdown-body"><img alt="本"><button class="lightbox-trigger-button" aria-label="原文"></button></div>';
  document.body.append(root);
  const locale = i18n.locale;
  try {
    i18n.setLocale("ja");
    const cleanup = setupImageLightboxTrigger(root);
    const [button, other] = root.querySelectorAll("button");
    expect(button).toHaveAccessibleName("画像を拡大表示");
    const labels = localizeExpandButtons(root, "ja");
    i18n.setLocale("en");
    labels.update("en");
    expect(button).toHaveAccessibleName("Enlarge image");
    expect(other).toHaveAccessibleName("原文");
    button.click();
    lightboxStore.closeFrom(root.firstElementChild!);
    expect(lightboxStore.open).toBe(true);
    cleanup();
    expect(lightboxStore.open).toBe(false);
  } finally {
    i18n.setLocale(locale);
  }
});

it("図の foreignObject に含まれる画像には操作部品を挿入しない", () => {
  const root = document.createElement("div");
  root.innerHTML = '<svg><foreignObject><img alt="凡例"></foreignObject></svg><img alt="本文">';
  const svg = root.querySelector("svg")!;
  const before = svg.outerHTML;
  const cleanup = setupImageLightboxTrigger(root);
  expect(svg.outerHTML).toBe(before);
  expect(root.querySelectorAll(".lightbox-trigger-button")).toHaveLength(1);
  cleanup();
});
