import { tick } from "svelte";

type SvgScreen = "mermaid" | "mermaid-custom";
type LightboxContent =
  | { type: "image"; src: string; alt: string }
  | { type: "svg"; svg: SVGSVGElement; screen: SvgScreen };

function createLightboxStore() {
  let origin: { root: HTMLElement; button: HTMLButtonElement } | null = null;
  let content = $state.raw<LightboxContent | null>(null);

  return {
    get content() {
      return content;
    },
    get open() {
      return content !== null;
    },
    show(item: LightboxContent, root: HTMLElement, button: HTMLButtonElement) {
      origin = { root, button };
      content = item;
    },
    closeFrom(root: Element) {
      if (origin?.root === root) {
        content = null;
        origin = null;
      }
    },
    async close() {
      const from = origin;
      content = null;
      // 背景の inert が外れてから、起動元が残っている場合だけ戻す。
      await tick();
      if (!from || from !== origin) return;
      origin = null;
      if (
        document.activeElement === document.body &&
        from.button.isConnected &&
        from.root.contains(from.button)
      )
        from.button.focus({ preventScroll: true });
    },
  };
}

export const lightboxStore = createLightboxStore();
