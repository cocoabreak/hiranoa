import { nativeComparisonPath, nativeDocumentIdentity } from "$lib/document-sources";
import type { Tab } from "$lib/types";
import type { ReadingPosition } from "$lib/markdown/reading-position";
import type { ScrollViewMode } from "./session-ui-state.svelte";
import { createPaneScopedStore, workspaceStore } from "./workspace.svelte";

const MAX_ENTRIES = 50;
export type Direction = -1 | 1;

export function documentIdentity({ source, document, path }: Tab) {
  if (!source || !document) return path;
  return (
    nativeDocumentIdentity(source, document) ??
    JSON.stringify([nativeComparisonPath(source.nativePath), document.path])
  );
}

export function viewMode(tab: Tab): ScrollViewMode {
  return tab.renderMode === "safe" ? "safe" : (tab.viewMode ?? "rendered");
}

export interface Location {
  revision: number;
  position: ReadingPosition;
  heading?: string;
}

interface Visit {
  id: number;
  documentId: string;
  path: string;
  title: string;
  owner?: string;
  positions: Partial<Record<ScrollViewMode, Location>>;
}

export interface Candidate {
  entry: Visit;
  tab?: Tab;
  location?: Location;
}

interface Travel {
  from: number;
  to: number;
  direction: Direction;
  documentId: string;
  tabId?: string;
  mode?: ScrollViewMode;
  valid(): boolean;
  retry?: boolean;
  // 仮表示中に閉じた起点を開き直す間だけ、表示中の文書への要求を退避する。
  preview?: Travel;
}

// 1 ペインにつき 1 列。位置の変更では他の訪問を変更せず、分割後の値も共有更新しない。
export function createHistoryStore() {
  let entries = $state.raw<Visit[]>([]);
  let index = $state(-1);
  let staged = $state.raw<Location>();
  let request = $state.raw<Travel>();
  let sequence = 0;

  function append(entry: Visit) {
    entries = [...entries.slice(0, index + 1), entry].slice(-MAX_ENTRIES);
    index = entries.length - 1;
  }

  function update(tab: Tab, location: Location) {
    const here = entries[index];
    if (request && !request.valid()) request = undefined;
    if (tab.sample || request || !here || here.documentId !== documentIdentity(tab)) return;
    entries = entries.with(index, {
      ...here,
      owner: tab.id,
      positions: { ...here.positions, [viewMode(tab)]: location },
    });
  }

  function record(tab: Tab | undefined) {
    if (!tab || tab.sample) {
      request = undefined;
      staged = undefined;
      return;
    }
    const documentId = documentIdentity(tab);
    // 履歴からの再オープンでも Source ID が変わり得る。表示名では判定しない。
    if (
      entries.some(
        (e) => e.documentId === documentId && (e.path !== tab.path || e.title !== tab.title)
      )
    ) {
      entries = entries.map((e) =>
        e.documentId === documentId ? { ...e, path: tab.path, title: tab.title } : e
      );
    }
    if (
      request &&
      request.valid() &&
      request.documentId === documentId &&
      (!request.tabId || (request.tabId === tab.id && request.mode === viewMode(tab)))
    ) {
      if (request.preview) {
        // 再オープン先のタブが選ばれた。以降は表示していた側からの通常の移動として
        // 描画を待つ。先に描画を開始したビューも同じ要求を照合できるよう参照を保つ。
        const origin = request.preview.to;
        index = entries.findIndex((e) => e.id === origin);
        request.from = origin;
        request.preview = undefined;
      }
      return;
    }
    if (request?.preview?.tabId === tab.id || entries[index]?.documentId === documentId) return;
    request = undefined;
    staged = undefined;
    append({ id: ++sequence, documentId, path: tab.path, title: tab.title, positions: {} });
  }

  function candidate(entry: Visit, tab?: Tab): Candidate {
    const location = tab && entry.owner === tab.id ? entry.positions[viewMode(tab)] : undefined;
    return { entry, tab, location };
  }

  // 別文書は連続した訪問をまとめて探索する。今のモードで読める位置が
  // 1 件もなければ、進行方向から見た最初の ID を文書だけの訪問に使う。
  function next(direction: Direction, tabs: Tab[]): Candidate | undefined {
    const here = entries[index];
    if (!here) return;
    const findTab = (entry: Visit) =>
      tabs.find((t) => !t.sample && documentIdentity(t) === entry.documentId);
    if (staged)
      return direction === -1 ? { entry: here, tab: findTab(here), location: staged } : undefined;
    let cursor = index + direction;
    while (entries[cursor]) {
      const first = entries[cursor];
      const tab = findTab(first);
      do {
        const dest = candidate(entries[cursor], tab);
        if (dest.location) return dest;
        cursor += direction;
      } while (entries[cursor]?.documentId === first.documentId);
      if (first.documentId !== here.documentId) return { entry: first, tab };
    }
  }

  function peek(direction: Direction, tabs: Tab[], activeId?: string | null) {
    const active = request?.preview ?? request;
    if (
      active &&
      active.documentId !== entries[index]?.documentId &&
      tabs.some((t) => t.id === activeId && documentIdentity(t) === active.documentId)
    ) {
      const id = direction === active.direction ? active.to : active.from;
      const entry = entries.find((e) => e.id === id);
      if (entry)
        return candidate(
          entry,
          tabs.find((t) => documentIdentity(t) === entry.documentId)
        );
    }
    return next(direction, tabs);
  }

  function confirm(travel: Travel) {
    if (travel !== request || !travel.valid() || entries[index]?.id !== travel.from) return false;
    const target = entries.findIndex((e) => e.id === travel.to);
    if (target < 0) return false;
    index = target;
    request = undefined;
    return true;
  }

  function range(at: number) {
    const doc = entries[at].documentId;
    let start = at,
      end = at;
    while (entries[start - 1]?.documentId === doc) start--;
    while (entries[end + 1]?.documentId === doc) end++;
    return { start, end };
  }

  return {
    get entries() {
      return entries;
    },
    get index() {
      return index;
    },
    get current() {
      return entries[index];
    },
    get request() {
      return request;
    },
    record,
    update,
    peek,
    confirm,
    // 目次の移動中は停止時の候補だけを先に見せる。件数・分岐は停止時に確定する。
    stage(origin?: Location) {
      staged = origin;
    },
    jump(tab: Tab, origin: Location, destination: Location) {
      staged = undefined;
      if (tab.sample || !entries[index] || entries[index].documentId !== documentIdentity(tab))
        return;
      update(tab, origin);
      append({
        ...entries[index],
        id: ++sequence,
        owner: tab.id,
        positions: { [viewMode(tab)]: destination },
      });
    },
    begin(dest: Candidate, direction: Direction, valid: () => boolean) {
      const prior = request?.preview ?? request;
      request = {
        preview:
          !dest.tab && prior?.from === dest.entry.id ? { ...prior, valid, retry: true } : undefined,
        from: entries[index].id,
        to: dest.entry.id,
        documentId: dest.entry.documentId,
        tabId: dest.tab?.id,
        mode: dest.tab && viewMode(dest.tab),
        direction,
        valid,
      };
      return request;
    },
    // 未確定の図から手動操作に移るときだけ、表示中の別文書を現在地にする。
    interrupt(tab: Tab) {
      const active = request?.preview ?? request;
      if (
        active &&
        active.documentId === documentIdentity(tab) &&
        active.documentId !== entries[index]?.documentId
      ) {
        const at = entries.findIndex((e) => e.id === active.to);
        if (at >= 0) index = at;
      }
      request = undefined;
    },
    cancel(travel: Travel) {
      if (request === travel) request = travel.preview;
    },
    fail(travel: Travel) {
      if (request === travel) request = travel.preview ?? { ...travel, retry: true };
    },
    missing(travel: Travel) {
      if (request !== travel || !travel.valid()) return;
      entries = entries.filter((e) => e.id !== travel.to);
      // 起点自体の削除なら、実際に表示されている文書を起点にして同方向へ進む。
      const origin = travel.preview?.to ?? travel.from;
      index = entries.findIndex((e) => e.id === origin);
      request = undefined;
    },
    // 本文の版が変わったときだけ照合。同じタブの他モードの記録は次の表示まで保留する。
    validate(tab: Tab, revision: number, resolve: (p: ReadingPosition) => Location | undefined) {
      const mode = viewMode(tab);
      const documentId = documentIdentity(tab);
      if (
        !entries.some(
          (e) => e.owner === tab.id && e.positions[mode] && e.positions[mode]?.revision !== revision
        )
      )
        return;
      entries = entries.map((entry) => {
        const saved = entry.positions[mode];
        if (entry.owner !== tab.id || !saved || saved.revision === revision) return entry;
        const match = entry.documentId === documentId ? resolve(saved.position) : undefined;
        return {
          ...entry,
          positions: { ...entry.positions, [mode]: match },
        };
      });
    },
    // 表示中の DOM で照合を終えてから、同じ連続区間内で有効な候補を選び直す。
    arrival(tab: Tab, onSkip?: (travel: Travel) => void) {
      if (!request || request.retry || request.documentId !== documentIdentity(tab)) return;
      if (
        !request.valid() ||
        (request.tabId && (request.tabId !== tab.id || request.mode !== viewMode(tab)))
      ) {
        request = undefined;
        return;
      }
      let at = entries.findIndex((e) => e.id === request?.to);
      if (at < 0) return;
      const { direction, from } = request;
      if (from !== request.to && entries[index].documentId === request.documentId) {
        // 読み込み中に地点が失効した場合、同一文書に数値だけで着地しない。
        const alternative = next(direction, [tab]);
        if (!alternative?.location) {
          const stale = request;
          request = undefined;
          if (alternative) onSkip?.(stale);
          return;
        }
        if (alternative.entry.id !== request.to) {
          at = entries.indexOf(alternative.entry);
          request = { ...request, to: alternative.entry.id };
        }
      } else if (from !== request.to) {
        const { start, end } = range(at);
        const boundary = direction === -1 ? end : start;
        at = boundary;
        while (at >= start && at <= end && !candidate(entries[at], tab).location) at += direction;
        if (at < start || at > end) at = boundary;
        if (entries[at].id !== request.to) request = { ...request, to: entries[at].id };
      }
      return { travel: request, location: candidate(entries[at], tab).location };
    },
    forget(tab: Tab, wasActive = false) {
      const doc = documentIdentity(tab);
      // 別文書の仮表示中、背後の起点を閉じてもその訪問 ID と移動要求は有効。
      if (request && (request.documentId === doc || wasActive)) request = undefined;
      const currentId = entries[index]?.id;
      const kept: Visit[] = [];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (entry.documentId !== doc) {
          kept.push(entry);
          continue;
        }
        const { end } = range(i);
        const representative = index >= i && index <= end ? entries[index] : entry;
        kept.push({ ...representative, owner: undefined, positions: {} });
        i = end;
      }
      entries = kept;
      index = entries.findIndex((e) => e.id === currentId);
    },
    section(tab: Tab) {
      if (tab.sample || entries[index]?.documentId !== documentIdentity(tab)) return;
      const { start, end } = range(index);
      return { visits: entries.slice(start, end + 1), offset: index - start };
    },
    seed(section: { visits: Visit[]; offset: number }, tabId: string) {
      entries = section.visits.map((e) => ({ ...e, id: ++sequence, owner: e.owner && tabId }));
      index = section.offset;
    },
  };
}

export const historyStore = createPaneScopedStore(createHistoryStore);

// 別ペインに移った後、遅れた完了通知で位置やフォーカスを上書きしない。
workspaceStore.onDeactivate((id) => {
  const history = historyStore.forPane(id);
  if (history.request) history.fail(history.request);
});
