import { untrack } from "svelte";
import { readingMessages } from "$lib/i18n/reading";
import { i18n, type Locale } from "$lib/i18n/index.svelte";
import { lightboxStore } from "$lib/stores/lightbox.svelte";

// 分割時に同じ本文の後処理が再実行される。本文由来のクラス名と区別し、
// 自分で生成したラッパーの中にある画像だけは既存のボタンを使い続ける。
const imageWrappers = new WeakMap<HTMLImageElement, HTMLSpanElement>();

const EXPAND_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/></svg>`;

type ExpandKind = "image" | "diagram";
const kinds = new WeakMap<HTMLButtonElement, ExpandKind>();

function label(button: HTMLButtonElement, kind: ExpandKind, locale: Locale) {
  button.lang = locale;
  button.setAttribute("aria-label", readingMessages[locale].lightbox[kind]);
}

// 言語変更で図を再描画せず、アプリが生成したボタンだけを更新する。
export function localizeExpandButtons(root: HTMLElement, locale: Locale) {
  return {
    update(next: Locale) {
      if (next === locale) return;
      locale = next;
      for (const button of root.querySelectorAll<HTMLButtonElement>(
        "button.lightbox-trigger-button"
      )) {
        const kind = kinds.get(button);
        if (kind) label(button, kind, locale);
      }
    },
  };
}

export function createExpandButton(
  kind: ExpandKind,
  onOpen: (button: HTMLButtonElement) => void
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lightbox-trigger-button";
  button.innerHTML = EXPAND_ICON;
  button.firstElementChild?.setAttribute("aria-hidden", "true");
  kinds.set(button, kind);
  untrack(() => label(button, kind, i18n.locale));
  button.addEventListener("click", (e) => {
    // 画像がリンクで囲まれている場合、リンク遷移よりライトボックス表示を優先する
    e.preventDefault();
    e.stopPropagation();
    onOpen(button);
  });
  return button;
}

/**
 * コンテナ内の img を inline-block のラッパーspanで包み、展開アイコンを追加する。
 * バッジ画像等の横並び表示（display: inline）を崩さないよう、ラッパーはblockにしない。
 * @returns このコンテナから開いた拡大表示を閉じる関数
 */
export function setupImageLightboxTrigger(container: HTMLElement): () => void {
  container.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
    // 図の内部は SVG・PNG 出力にも使うため、図専用のボタンだけで操作する。
    if (img.closest("svg") || imageWrappers.get(img) === img.parentElement) return;
    const wrapper = document.createElement("span");
    wrapper.className = "lightbox-trigger-wrapper";
    img.parentElement?.insertBefore(wrapper, img);
    wrapper.appendChild(img);
    wrapper.appendChild(
      createExpandButton("image", (button) =>
        lightboxStore.show({ type: "image", src: img.src, alt: img.alt }, container, button)
      )
    );
    imageWrappers.set(img, wrapper);
  });

  return () => lightboxStore.closeFrom(container);
}
