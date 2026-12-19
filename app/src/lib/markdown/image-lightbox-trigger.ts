import { lightboxStore } from "$lib/stores/lightbox.svelte";

// 分割時に同じ本文の後処理が再実行される。本文由来のクラス名と区別し、
// 自分で生成したラッパーの中にある画像だけは既存のボタンを使い続ける。
const imageWrappers = new WeakMap<HTMLImageElement, HTMLSpanElement>();

const EXPAND_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/></svg>`;

export function createExpandButton(onOpen: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lightbox-trigger-button";
  button.innerHTML = EXPAND_ICON;
  button.setAttribute("aria-label", "拡大表示");
  button.addEventListener("click", (e) => {
    // 画像がリンクで囲まれている場合、リンク遷移よりライトボックス表示を優先する
    e.preventDefault();
    e.stopPropagation();
    onOpen();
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
    if (imageWrappers.get(img) === img.parentElement) return;
    const wrapper = document.createElement("span");
    wrapper.className = "lightbox-trigger-wrapper";
    img.parentElement?.insertBefore(wrapper, img);
    wrapper.appendChild(img);
    wrapper.appendChild(createExpandButton(() => lightboxStore.openImage(img.src, img.alt, img)));
    imageWrappers.set(img, wrapper);
  });

  return () => lightboxStore.closeFrom(container);
}
