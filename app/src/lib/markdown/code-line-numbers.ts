/** 行番号は CSS カウンターで表示し、検索・注釈・コピー対象のテキストは変更しない。 */
export function setCodeLineNumbers(root: HTMLElement | DocumentFragment, enabled: boolean) {
  for (const block of root.querySelectorAll("pre.shiki[data-source-line]")) {
    block.classList.toggle("line-numbers", enabled);
  }
}
