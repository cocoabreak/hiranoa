import { MAX_PANEL_WIDTH, MIN_PANEL_WIDTH } from "./stores/settings.svelte";

const SIDEBAR_BREAKPOINT = 640;
const SIDEBAR_RESERVE = 380;
const DOCUMENT_RESERVE = 340;
const SPLIT_RESERVE = 850;

interface LayoutInput {
  contentWidth: number;
  narrowToc: boolean;
  split: boolean;
  sidebarVisible: boolean;
  tocVisible: boolean;
  sidebarWidth: number;
  tocWidth: number;
}

export interface PanelLimit {
  compact: boolean;
  max: number | null;
}

function limit(available: number): number | null {
  return available < MIN_PANEL_WIDTH ? null : Math.min(MAX_PANEL_WIDTH, Math.floor(available));
}

// 常設可否と操作の上限は同じ余白から求める。幅の未計測時は一時表示を強制しない。
export function panelLayout(input: LayoutInput) {
  const width = input.contentWidth || Infinity;
  const workspace = width - (input.split ? SPLIT_RESERVE : DOCUMENT_RESERVE);
  const left = width < SIDEBAR_BREAKPOINT ? null : limit(width - SIDEBAR_RESERVE);
  const compact = left === null || input.sidebarWidth > left;
  const sidebar = !compact && input.sidebarVisible ? input.sidebarWidth : 0;
  const right = input.narrowToc ? null : limit(workspace - sidebar);
  const compactToc = right === null || input.tocWidth > right;

  // 右側が既に常設されているときだけ、その分を左の拡大可能な範囲から引く。
  const max =
    left !== null && !compactToc && input.tocVisible
      ? limit(Math.min(left, workspace - input.tocWidth))
      : left;
  return { sidebar: { compact, max }, toc: { compact: compactToc, max: right } };
}
