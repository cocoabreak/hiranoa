import type { readingPositions, ReadingPosition } from "$lib/markdown/reading-position";
import type { readingFocus } from "$lib/actions/reading-focus";
import type { ScrollViewMode } from "./session-ui-state.svelte";

interface Identity {
  tabId: string;
  documentId: string;
  revision: number;
  mode: ScrollViewMode;
}

export interface ReadingView extends Identity {
  documentFocus: ReturnType<typeof readingFocus>;
  blocks: Pick<ReturnType<typeof readingPositions>, "identify" | "find">;
  readonly presented: boolean;
  current(): boolean;
  capture(): ReadingPosition;
  saveSession?(): void;
  restore(position: ReadingPosition): void;
  reflow(change?: "zoom" | "layout"): void;
  jump(target: HTMLElement, drawer: boolean): boolean;
  trackAnchor(target: HTMLElement): void;
  startSearch(): void;
  scrollToMatch(target: HTMLElement, fromGlobal?: boolean): "waiting" | void;
  stopSearchMove(only?: "pending"): void;
  retainSearchBlock(block: HTMLElement, part: HTMLElement): void;
  finishSearch(): void;
  interrupt(): void;
  leave(): void;
  navigate(): boolean;
}

interface SavedPosition extends Identity {
  position: ReadingPosition;
}

// 現在のビューと、分割直後の初回描画待ちの位置だけを管理する。
export function createReadingPositionStore() {
  const views = new Map<string, ReadingView>();
  const pending = new Map<string, SavedPosition>();

  function active(paneId: string) {
    const view = views.get(paneId);
    return view?.current() ? view : undefined;
  }

  return {
    active,
    forget(tabId: string) {
      for (const [pane, queued] of pending) if (queued.tabId === tabId) pending.delete(pane);
    },
    attach(paneId: string, view: ReadingView) {
      views.set(paneId, view);
      const queued = pending.get(paneId);
      pending.delete(paneId);
      if (
        queued?.tabId === view.tabId &&
        queued.documentId === view.documentId &&
        queued.mode === view.mode &&
        queued.revision === view.revision
      )
        return queued.position;
    },
    detach(paneId: string, view: ReadingView) {
      if (views.get(paneId) === view) views.delete(paneId);
    },
    select(paneId: string, tabId?: string) {
      if (pending.get(paneId)?.tabId !== tabId) pending.delete(paneId);
    },
    dispose(paneId: string) {
      views.delete(paneId);
      pending.delete(paneId);
    },
    clear() {
      views.clear();
      pending.clear();
    },
    interrupt(paneId: string) {
      pending.delete(paneId);
      const view = active(paneId);
      view?.interrupt();
      view?.finishSearch();
    },
    jump(paneId: string, target: HTMLElement, drawer = false) {
      const view = active(paneId);
      if (view) return view.jump(target, drawer);
      if (views.has(paneId)) return false;
      target.scrollIntoView({ behavior: "smooth" });
      return true;
    },
    preserve(paneId: string) {
      const view = active(paneId);
      if (!view) return;
      const { tabId, documentId, revision, mode } = view;
      view.leave();
      const position = view.capture();
      view.restore(position);
      return { tabId, documentId, revision, mode, position };
    },
    queue(paneId: string, tabId: string, snapshot?: SavedPosition) {
      if (snapshot) pending.set(paneId, { ...snapshot, tabId });
    },
  };
}

export const readingPositionStore = createReadingPositionStore();
