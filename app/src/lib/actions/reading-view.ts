import { untrack } from "svelte";
import { scrollToAnchorTarget } from "$lib/markdown/toc-dom";
import { trackNavigationTarget } from "./navigation-target";
import { documentIdentity, historyStore, type Location } from "$lib/stores/history.svelte";
import { readingPositions, type ReadingPosition } from "$lib/markdown/reading-position";
import { restorePosition } from "$lib/markdown/restore-position";
import { readingPositionStore, type ReadingView } from "$lib/stores/reading-position.svelte";
import { sessionUiStateStore, type ScrollViewMode } from "$lib/stores/session-ui-state.svelte";
import { tocStore } from "$lib/stores/toc.svelte";
import { uiStore } from "$lib/stores/ui.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import type { SafeOutlineHeading, Tab } from "$lib/types";
import { headingFocus, isHeadingAvailable, revealHeading } from "./heading-focus";
import { readingFocus } from "./reading-focus";
import { resumeSettingsFocus, waitingForSettingsPosition } from "./settings-reading-focus";
import { hasFocusTrap } from "./focus-trap";
import { navigateHistory } from "./history-actions";
import { trackSearchMovement } from "./search-movement";

const JUMP_START_MS = 250;
const JUMP_IDLE_MS = 150;

interface ViewOptions {
  root: HTMLElement;
  paneId: string;
  tab: Tab;
  mode: ScrollViewMode;
  revision: number;
  digest?: string;
  reset: boolean;
  outline: SafeOutlineHeading[];
  images?: Promise<unknown>;
  current(): boolean;
  onNavigate(source?: "search"): void;
  stopPendingSearch?: () => void;
  onHeadingReminder?: (id: string | null) => void;
}

// 本文の差し替えごとに作り直す。タイマーや監視はこのビューだけの所有物。
export function mountReadingView(options: ViewOptions) {
  const { root, paneId, tab, mode, revision, outline, images, current, onNavigate } = options;
  const positions = readingPositions(root, mode, outline);
  const toc = tocStore.forPane(paneId);
  let last: ReadingPosition | undefined;
  let target: ReadingPosition | undefined;
  let sessionTarget: ReadingPosition | undefined;
  let correction: ReturnType<typeof restorePosition> | undefined;
  let media: Iterable<HTMLElement> | undefined;
  // 解決済みの Promise を調整のたびに渡すと、表示済みの画像も読み込み中と
  // 判断され、次のフレームで読者のスクロールを元へ戻してしまう。
  let pendingImages = images;
  void images?.then(() => {
    pendingImages = undefined;
  });
  const history = historyStore.forPane(paneId);
  let width = root.clientWidth;
  let split = workspaceStore.paneIds.length === 2;
  // 連続調整中の基準は、履歴・セッションに保存する現在の行頭と分ける。
  // 折り返し後の行頭を次の基準にすると、変更のたびに前の文字へずれていく。
  let layout: { position: ReadingPosition; top: number; block?: HTMLElement } | undefined;
  let scrolling = false;
  const widthChanging = () => (mode === "rendered" || split) && root.clientWidth !== width;
  let initialFrame = 0;
  let inactive = false;
  let presented = false;
  let navigationVersion = 0;
  let jump:
    | {
        from: Location;
        start: number;
        selectedAt: number;
        moved: boolean;
        element: HTMLElement;
        drawer: boolean;
      }
    | undefined;
  let jumpStop: ReturnType<typeof setTimeout> | undefined;
  let jumpFrame = 0;
  const alive = () => !inactive && current();
  const visible = () => alive() && root.clientWidth > 0 && root.clientHeight > 0;

  const handlers = new AbortController();
  const foreground = () => visible() && workspaceStore.activePaneId === paneId;
  const focus = headingFocus(root, foreground, toc.setActiveId, options.onHeadingReminder);
  const navigation = trackNavigationTarget(root, foreground, remember);

  // 本文では見出し以外の要素も同じ ID を持ち得る。原文のアンカーは抽出順の ID。
  function outlineHeading(logical: string) {
    if (!logical) return;
    return mode === "rendered"
      ? toc.headings.find((h) => h.referenceId === logical)
      : toc.headings.find((h) => h.id === `view-${paneId}-${logical}`);
  }

  function location(position: ReadingPosition): Location {
    return {
      revision,
      position,
      heading: outlineHeading(position.heading)?.text,
    };
  }

  function record() {
    if (!visible()) return;
    if (!presented) {
      presented = true;
      resumeSettingsFocus(root);
    }
    if (target && target === sessionTarget) return;
    sessionUiStateStore.setScroll(tab.id, mode, root.scrollTop);
  }

  function saveSession(position?: ReadingPosition) {
    if (
      mode !== "rendered" ||
      !options.digest ||
      tab.sample ||
      !presented ||
      target ||
      initialFrame ||
      !visible() ||
      widthChanging()
    )
      return;
    record();
    if (!root.scrollTop) return;
    sessionUiStateStore.setAnchor(
      tab.id,
      positions.toSession(position ?? positions.capture(), options.digest)
    );
  }

  function cancel() {
    navigation.cancel();
    cancelJumpFrame();
    cancelAnimationFrame(initialFrame);
    initialFrame = 0;
    correction?.cancel();
    correction = undefined;
    target = undefined;
  }

  function capture() {
    if (target && (!presented || (target.anchor && !history.request))) return target;
    if (visible()) return positions.capture();
    return last ?? { top: sessionUiStateStore.getScroll(tab.id, mode) ?? 0, heading: "" };
  }

  const search = trackSearchMovement(
    root,
    tab,
    history,
    positions,
    () => presented && visible(),
    () => location(capture()),
    navigation
  );

  function startSearch() {
    if (mode === "safe" || !visible() || !presented || history.search || tab.sample) return;
    interrupt("search");
    history.startSearch(tab, location(positions.capture()));
  }

  function scrollToMatch(element: HTMLElement, fromGlobal = false) {
    if (!visible() || mode === "safe" || workspaceStore.activePaneId !== paneId) return;
    // 初回の位置復元を止めると、切り替え直後の仮の座標が検索の起点になってしまう。
    if (!presented && (initialFrame || correction)) return "waiting" as const;
    if (!presented) return;
    if (fromGlobal || history.search || tab.sample) interrupt("search");
    else startSearch();
    search.move(element);
  }

  function remember() {
    if (jumpFrame) return;
    // 幅の変更直後はブラウザーのスクロール範囲の補正が ResizeObserver に先行し得る。
    if (!target && !initialFrame && !jump && visible() && !widthChanging()) {
      scrolling = false;
      last = positions.capture();
      history.update(tab, location(last));
      saveSession(last);
    }
  }

  function retainTarget(block: HTMLElement, part?: HTMLElement) {
    if (mode !== "rendered" || !visible()) return;
    const position = positions.captureTarget(block, part);
    if (position) layout = { position, block, top: root.scrollTop };
  }

  function trackAnchor(element: HTMLElement) {
    navigation.begin("link", element, () => scrollToAnchorTarget(element, "instant"));
    if (navigation.linkStart !== undefined) scheduleArrival(JUMP_START_MS);
  }

  function scheduleArrival(delay: number) {
    clearTimeout(jumpStop);
    jumpStop = setTimeout(arrive, delay);
  }

  function arrive() {
    clearTimeout(jumpStop);
    navigation.arrive("link");
    finishJump("arrived");
  }

  function cancelJumpFrame() {
    cancelAnimationFrame(jumpFrame);
    jumpFrame = 0;
  }

  // 拡大時の WebView2 では即時移動の後に直前のスクロール量が加算されることがある。
  // 次の描画で一度だけ位置を補正する。別の操作に移ったら取り消し、フォーカスは触らない。
  function keepArrival(element: HTMLElement) {
    const top = root.scrollTop;
    const y = element.getBoundingClientRect().top;
    jumpFrame = requestAnimationFrame(() => {
      jumpFrame = 0;
      if (!foreground() || root.scrollTop === top || !isHeadingAvailable(root, element)) return;
      // 同じフレームで図の高さをブラウザーが補った分は打ち消さない。
      const drift = element.getBoundingClientRect().top - y;
      if (drift) root.scrollTop += drift;
      record();
    });
  }

  function finishJump(reason: "arrived" | "command" | "zoom" | "interrupt" = "interrupt") {
    if (reason !== "arrived") focus.cancel();
    if (!jump) return;
    const { from, start, element, drawer } = jump;
    clearTimeout(jumpStop);
    jump = undefined;
    if (reason !== "arrived") root.scrollTo?.({ top: root.scrollTop, behavior: "instant" });
    // F6 と倍率変更は、途中の位置を記録する前に最後の選択先まで進める。
    const immediate = reason === "command" || reason === "zoom";
    const complete = immediate && isHeadingAvailable(root, element);
    if (complete) scrollToAnchorTarget(element, "instant");
    if (reason === "arrived" || complete) navigation.arrive("toc");
    else navigation.cancel("toc");
    history.stage();
    if (visible() && root.scrollTop !== start) {
      last = positions.capture();
      history.jump(tab, from, location(last));
      saveSession(last);
    }
    if (reason === "arrived" || complete) retainTarget(element);
    if (reason === "arrived") void focus.arrive(element, drawer);
    if (immediate) record();
    if (complete && focus.confirm(element)) {
      // 倍率変更では続くレイアウト補正が新しい高さで位置を合わせる。
      if (reason === "command") keepArrival(element);
      return element;
    }
  }

  const deactivate = workspaceStore.onDeactivate((id) => {
    if (id !== paneId) return;
    // ペインの切り替えだけでは DOM のフォーカスが変わらない場合がある。
    root.removeAttribute("data-reading-focus");
    navigation.cancel();
    cancelJumpFrame();
    finishJump();
    if (target && target === sessionTarget && presented) interrupt();
  });

  function interrupt(event?: Event | "search") {
    if (event instanceof MouseEvent && (event.button === 3 || event.button === 4)) return;
    if (mode === "rendered" && event instanceof WheelEvent && event.ctrlKey) return;
    // 幅通知より先に届いた通常入力を、その後の位置補正で打ち消さない。
    if (event instanceof Event) flushLayout();
    layout = undefined;
    search.stop();
    navigationVersion++;
    finishJump();
    history.interrupt(tab);
    cancel();
    onNavigate(event === "search" ? "search" : undefined);
    record();
  }

  // 旧 DOM が有効なうちに取り直す。仮表示中の再試行は元のスナップショットを使う。
  function leave() {
    // 再描画中に失効した候補を飛ばす場合、初回復元前の DOM はまだ出発地点を表さない。
    if (!alive() || !presented) return;
    layout = undefined;
    search.stop();
    finishJump();
    if (!history.request && visible() && !initialFrame) {
      last = capture();
      history.update(tab, location(last));
      saveSession(last);
    }
    const pending = target && target === sessionTarget;
    cancel();
    onNavigate();
    if (!pending) record();
  }

  function restore(position: ReadingPosition, travel?: NonNullable<typeof history.request>) {
    if (!alive()) return;
    if (position !== layout?.position || travel) layout = undefined;
    if (!layout?.block || focus.arrived() !== layout.block) focus.cancel();
    scrolling = false;
    cancel();
    last = position;
    if (!visible()) {
      if (travel) history.fail(travel);
      return;
    }
    if (!travel && history.request) history.fail(history.request);
    let confirmed = false;
    target = position;
    correction = restorePosition({
      root,
      reflow: !!layout,
      images: pendingImages,
      media: () => (media ??= root.querySelectorAll<HTMLElement>("img, .viewer-plugin--mermaid")),
      current: () =>
        alive() &&
        (!travel ||
          (workspaceStore.activePaneId === paneId &&
            (confirmed || (history.request === travel && travel.valid())))),
      // 文書先頭では幅に応じて変わる余白をスクロールで打ち消さない。
      locate: () =>
        position.top === 0 && !layout?.block
          ? { top: 0 }
          : layout
            ? positions.locateReflow(position)
            : (positions.locate(position) ??
              (position === sessionTarget ? { top: position.top } : undefined)),
      confirmed() {
        if (layout?.block) focus.realigned(layout.block);
        record();
        if (!travel || !history.confirm(travel)) return;
        confirmed = true;
        const heading = position.anchor ? position.heading : positions.capture().heading;
        toc.setActiveId(outlineHeading(heading)?.id ?? null);
        if (workspaceStore.activePaneId === paneId && !hasFocusTrap())
          root.focus({ preventScroll: true });
      },
      finish(provisional) {
        correction = undefined;
        target = undefined;
        if (travel && !confirmed) history.fail(travel);
        // 画像・図が確定しなかったときは、読み込み用の仮位置を保存しない。
        if (provisional && position === sessionTarget && visible())
          root.scrollTop = Math.max(
            0,
            Math.min(position.top, root.scrollHeight - root.clientHeight)
          );
        if (layout) layout.top = root.scrollTop;
        record();
        remember();
      },
    });
  }

  // 倍率は変更直前の DOM、幅は ResizeObserver が届く前の確定位置を使う。
  function restoreLayout(before?: ReadingPosition) {
    if (!visible() || initialFrame || jump || navigation.linkStart !== undefined) return;
    if (correction) {
      correction.refresh();
      return;
    }
    if (!presented || history.request) return;
    if (!layout) {
      const position = before ?? positions.capture();
      layout = { position, top: position.top };
    }
    restore(layout.position);
  }

  function onScroll() {
    if (!visible() || target || initialFrame || (widthChanging() && !jump)) return;
    scrolling = root.scrollTop !== last?.top;
    if (layout && root.scrollTop !== layout.top) layout = undefined;
    search.scroll();
    if (jump) {
      const moved = root.scrollTop !== jump.start;
      if (moved !== jump.moved) {
        jump.moved = moved;
        if (!tab.sample) history.stage(moved ? jump.from : undefined);
      }
    }
    if (jump || navigation.linkStart !== undefined) scheduleArrival(JUMP_IDLE_MS);
    record();
  }

  function settled() {
    // 連続選択では、新しいスクロールの開始前に前の scrollend が届くことがある。
    if (root.scrollTop === (jump?.selectedAt ?? navigation.linkStart)) return;
    onScroll();
    search.settled();
    arrive();
    remember();
  }

  function jumpTo(element: HTMLElement, drawer: boolean) {
    if (!visible() || workspaceStore.activePaneId !== paneId) return false;
    // 倍率変更直後の再選択では、補正前の位置を次の履歴の起点にしない。
    if (layout) correction?.flush();
    // 折りたたみの排他展開で位置が変わる前に、最初の出発地点を保存する。
    const from = jump?.from ?? location(positions.capture());
    const start = jump?.start ?? root.scrollTop;
    if (!search.finish(() => revealHeading(root, element))) return false;
    if (!jump) interrupt();
    const selectedAt = root.scrollTop;
    jump = { from, start, selectedAt, moved: jump?.moved ?? false, element, drawer };
    focus.request();
    navigation.begin("toc", element, () => {
      scrollToAnchorTarget(element, "instant");
      focus.realigned(element);
    });
    scheduleArrival(JUMP_START_MS);
    scrollToAnchorTarget(element, "smooth");
    if (root.scrollTop !== selectedAt) onScroll();
    return true;
  }

  function navigate() {
    const arrival = history.arrival(tab, ({ direction, valid }) => {
      // 同じ文書に候補が残らず、次の候補は別文書。現在の描画を抜けてから再探索する。
      const version = navigationVersion;
      queueMicrotask(() => {
        if (
          valid() &&
          alive() &&
          workspaceStore.activePaneId === paneId &&
          version === navigationVersion
        )
          void navigateHistory(direction);
      });
    });
    if (!arrival) return false;
    onNavigate();
    const position = arrival.location?.position ?? {
      top: sessionUiStateStore.getScroll(tab.id, mode) ?? 0,
      heading: "",
    };
    restore(position, arrival.travel);
    return true;
  }

  const view: ReadingView = {
    blocks: positions,
    get presented() {
      return presented;
    },
    documentFocus: readingFocus(
      root,
      foreground,
      () => layout?.block ?? positions.visibleBlock(),
      handlers.signal,
      () => {
        options.stopPendingSearch?.();
        flushLayout();
      },
      { arrived: focus.arrived, complete: () => finishJump("command"), remind: focus.remind }
    ),
    tabId: tab.id,
    documentId: documentIdentity(tab),
    revision,
    mode,
    current: alive,
    capture,
    saveSession,
    restore,
    reflow(change) {
      // 一時パネルを開き直した場合も倍率キーは有効。フォーカスを移さず、旧倍率で到着させる。
      if (change === "zoom" && jump && foreground()) finishJump("zoom");
      restoreLayout();
    },
    startSearch,
    scrollToMatch,
    stopSearchMove: search.stop,
    retainSearchBlock(block, part) {
      navigation.retainSearchBlock(block);
      retainTarget(block, part);
    },
    finishSearch: search.finish,
    interrupt,
    jump: jumpTo,
    trackAnchor,
    leave,
    navigate,
  };
  const queued = readingPositionStore.attach(paneId, view);
  history.validate(tab, revision, (position) =>
    positions.matches(position) ? location(position) : undefined
  );
  const saved = sessionUiStateStore.getScroll(tab.id, mode) ?? (options.reset ? 0 : root.scrollTop);
  if (!navigate()) {
    if (queued || saved > 0) {
      // 通常のタブ復元でも、未描画の図は高さが 0 でスクロール範囲から外れ得る。
      // 同じタブ・版・モード・保存値の図なら一旦枠を表示し、描画後に比率を適用する。
      const prior = history.entries.findLast(
        (e) =>
          e.owner === tab.id &&
          e.positions[mode]?.revision === revision &&
          e.positions[mode]?.position.top === saved
      )?.positions[mode]?.position;
      if (!queued)
        sessionTarget = positions.fromSession(
          sessionUiStateStore.anchor(tab.id),
          options.digest,
          saved
        );
      restore(
        queued ??
          sessionTarget ??
          (prior?.anchor?.ratio !== undefined ? prior : { top: saved, heading: "" })
      );
    } else {
      last = { top: saved, heading: "" };
      initialFrame = requestAnimationFrame(() => {
        initialFrame = 0;
        if (!visible()) return;
        root.scrollTop = saved;
        record();
        if (split) remember();
      });
    }
  }

  function updateWidth() {
    search.resize();
    const next = root.clientWidth;
    const wasSplit = split;
    split = workspaceStore.paneIds.length === 2;
    if (next === width && split === wasSplit) return;
    const wasVisible = width > 0;
    width = next;
    if (!width) {
      if (jump) finishJump();
      if (history.request && target) history.fail(history.request);
      last = target ?? last;
      cancel();
    } else if (!wasVisible && !presented && last) {
      // 幅 0 で開いた分割ペインには、初めて見えるときに保存位置を適用する。
      restore(last);
    } else if (mode === "rendered" && last) {
      // まだ停止していない移動や、新たに先頭から／先頭へ移ったときは、
      // その操作を優先する。再表示と、全文が収まって末尾に丸めた場合は除く。
      if (
        wasVisible &&
        !target &&
        (scrolling ||
          (last.top !== root.scrollTop &&
            (!last.top || !root.scrollTop) &&
            root.scrollHeight > root.clientHeight))
      ) {
        layout = undefined;
        remember();
        return;
      }
      restoreLayout(last);
      // ResizeObserver では既に新しい幅で計測できる。描画前に適用する。
      if (layout) correction?.flush();
    } else if (correction) {
      correction.refresh();
    } else if (last && (split || wasSplit)) {
      restore(last);
    }
  }
  function flushLayout() {
    if (mode === "rendered" && widthChanging()) updateWidth();
    if (layout) correction?.flush();
  }
  const resize = new ResizeObserver(updateWidth);
  // 本文の最大行幅に達した後は左右の余白だけが変わる。
  resize.observe(root, { box: "border-box" });

  function onKey(event: KeyboardEvent) {
    if (event.key === "Tab") {
      // 次のリンクへ移ったときのブラウザーのスクロールも優先する。
      cancelJumpFrame();
      navigation.cancel();
      if (layout && correction && event.target instanceof Node && root.contains(event.target))
        interrupt();
    } else if (
      ["ArrowDown", "ArrowUp", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)
    ) {
      if (event.target instanceof Node && root.contains(event.target)) {
        flushLayout();
        interrupt();
      }
      // 目次や検索欄にフォーカスが残っている時も、手動操作を優先する。
      else navigation.cancel();
    }
  }
  const listener = { capture: true, passive: true, signal: handlers.signal };
  // 復元直後は本文にフォーカスがない。F6 や Tab などで操作を始めた後は引き戻さない。
  if (sessionTarget)
    window.addEventListener(
      "keydown",
      (event) => {
        if (!target || target !== sessionTarget || !foreground()) return;
        // 設定での選択や、閉じた直後のキー入力で仮位置を確定させない。
        if (uiStore.settingsPanelOpen || waitingForSettingsPosition(root)) return;
        // 再読み込み・終了は表示途中の座標を確定せず、保存済みの位置を引き継ぐ。
        if (
          ["Shift", "Control", "Alt", "Meta", "F5"].includes(event.key) ||
          (event.altKey && event.key === "F4") ||
          ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r")
        )
          return;
        interrupt();
      },
      listener
    );
  root.addEventListener("scroll", onScroll, { signal: handlers.signal });
  root.addEventListener("scrollend", settled, { signal: handlers.signal });
  window.addEventListener("keydown", onKey, listener);
  for (const type of ["wheel", "pointerdown", "touchstart"])
    root.addEventListener(type, interrupt, listener);

  return () => {
    deactivate();
    clearTimeout(jumpStop);
    untrack(search.stop);
    if (jump) untrack(finishJump);
    inactive = true;
    focus.destroy();
    handlers.abort();
    resize.disconnect();
    cancel();
    untrack(() => readingPositionStore.detach(paneId, view));
  };
}
