import { afterEach, expect, it, vi } from "vitest";
import { lightboxStore } from "$lib/stores/lightbox.svelte";
import { setupImageLightboxTrigger } from "./image-lightbox-trigger";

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
