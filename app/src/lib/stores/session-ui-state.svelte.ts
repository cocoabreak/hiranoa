import { SvelteMap } from "svelte/reactivity";
import type { SessionAnchor } from "$lib/session-anchor";

export type ScrollViewMode = "rendered" | "source" | "safe";

export interface ScrollPositions {
  rendered?: number;
  source?: number;
  safe?: number;
}

export function shouldRestoreScroll(
  viewKey: string | null,
  previousViewKey: string | null,
  restoredPositionsChanged: boolean
): boolean {
  return viewKey !== previousViewKey || restoredPositionsChanged;
}

function validScrollPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function sanitizeScrollPositions(value: unknown): ScrollPositions {
  if (!value || typeof value !== "object") return {};
  const candidate = value as Record<string, unknown>;
  const result: ScrollPositions = {};
  if (validScrollPosition(candidate.rendered)) result.rendered = candidate.rendered;
  if (validScrollPosition(candidate.source)) result.source = candidate.source;
  if (validScrollPosition(candidate.safe)) result.safe = candidate.safe;
  return result;
}

export function createSessionUiStateStore() {
  let scrollPositions = $state<Map<string, ScrollPositions>>(new Map());
  let version = $state(0);
  const restores = new SvelteMap<string, number>();
  const anchors = new Map<string, SessionAnchor>();
  let versionTimer: ReturnType<typeof setTimeout> | undefined;

  function scheduleVersionChange() {
    clearTimeout(versionTimer);
    versionTimer = setTimeout(() => {
      versionTimer = undefined;
      version++;
    }, 200);
  }

  return {
    get version() {
      return version;
    },
    restoreVersion(tabId: string) {
      return restores.get(tabId) ?? 0;
    },
    getScroll(tabId: string, mode: ScrollViewMode): number | undefined {
      return scrollPositions.get(tabId)?.[mode];
    },
    setScroll(tabId: string, mode: ScrollViewMode, position: number) {
      if (!validScrollPosition(position)) return;
      const current = scrollPositions.get(tabId);
      if (current?.[mode] === position) return;
      if (mode === "rendered" && anchors.has(tabId)) {
        // DPI 切替時、非表示になる直前に scrollTop だけが端数分丸められることがある。
        // 元の値を基準にして、細かい連続スクロールは累積 1 px から反映する。
        if (position > 0 && Math.abs(position - (current?.rendered ?? 0)) < 1) return;
        anchors.delete(tabId);
      }
      const next = new Map(scrollPositions);
      next.set(tabId, { ...current, [mode]: position });
      scrollPositions = next;
      scheduleVersionChange();
    },
    anchor(tabId: string) {
      return anchors.get(tabId);
    },
    setAnchor(tabId: string, anchor?: SessionAnchor) {
      if (anchor && scrollPositions.get(tabId)?.rendered) anchors.set(tabId, anchor);
      else if (!anchors.delete(tabId)) return;
      scheduleVersionChange();
    },
    restoreScrollPositions(tabId: string, value: unknown, anchor?: SessionAnchor) {
      const restored = sanitizeScrollPositions(value);
      if (Object.keys(restored).length === 0) return;
      if (anchor && restored.rendered) anchors.set(tabId, anchor);
      else anchors.delete(tabId);
      const next = new Map(scrollPositions);
      next.set(tabId, restored);
      scrollPositions = next;
      version++;
      restores.set(tabId, (restores.get(tabId) ?? 0) + 1);
    },
    snapshot(tabId: string): ScrollPositions {
      return { ...(scrollPositions.get(tabId) ?? {}) };
    },
    deleteTab(tabId: string) {
      if (!scrollPositions.has(tabId)) return;
      restores.delete(tabId);
      anchors.delete(tabId);
      const next = new Map(scrollPositions);
      next.delete(tabId);
      scrollPositions = next;
      version++;
    },
    clear() {
      if (scrollPositions.size === 0) return;
      restores.clear();
      anchors.clear();
      scrollPositions = new Map();
      version++;
    },
  };
}

export const sessionUiStateStore = createSessionUiStateStore();
