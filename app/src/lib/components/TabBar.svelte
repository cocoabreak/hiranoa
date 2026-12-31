<script lang="ts">
  import { openOtherPaneLabel, moveOtherPaneLabel } from "$lib/pane-labels";

  import { runCommand } from "$lib/commands/registry";
  import { Pin, PinOff, FileText, X, Plus } from "@lucide/svelte";
  import { LogicalPosition } from "@tauri-apps/api/dpi";
  import { Menu, type MenuItemOptions, type SubmenuOptions } from "@tauri-apps/api/menu";
  import { reopenRecentlyClosedTab } from "$lib/actions/tab-actions";
  import { onTabFeedback } from "$lib/actions/tab-feedback";
  import { canReorderTab, reorderTab, tabMoves } from "$lib/actions/tab-reorder";
  import { tabStore as sharedtabStore } from "$lib/stores/tab.svelte";
  import { i18n, type Locale } from "$lib/i18n/index.svelte";

  import { copyTabToOther, moveTabToOther } from "$lib/actions/workspace-actions";
  import { workspaceStore } from "$lib/stores/workspace.svelte";
  import { onMount, tick, untrack } from "svelte";
  import FileName from "./FileName.svelte";
  import { tabLocations } from "./tab-locations";
  let {
    paneId = workspaceStore.activePaneId,
    split = false,
  }: { paneId?: string; split?: boolean } = $props();
  const tabStore = untrack(() => sharedtabStore.forPane(paneId));
  const barId = $props.id();

  const m = $derived(i18n.m);
  const locations = $derived(tabLocations(tabStore.tabs, m.tabs.location));
  const DRAG_THRESHOLD_PX = 5;
  const ANNOUNCE_DELAY_MS = 150;
  let bar: HTMLDivElement;
  let spoken = $state("");
  let timer: ReturnType<typeof setTimeout>;
  let selected: string | null = null;
  let feedbackLocale: Locale;

  function clearFeedback() {
    clearTimeout(timer);
    selected = null;
    spoken = "";
  }

  // 直接選択やタブの閉鎖、言語変更後に以前の通知を残さない。
  $effect(() => {
    const locale = i18n.locale;
    if (tabStore.activeTabId !== selected || locale !== feedbackLocale) clearFeedback();
  });

  onMount(() => {
    const deactivate = workspaceStore.onDeactivate((id) => {
      if (id === paneId) clearFeedback();
    });
    const unsubscribe = onTabFeedback(paneId, (result) => {
      clearFeedback();
      selected = tabStore.activeTabId;
      feedbackLocale = i18n.locale;
      const focused = document.activeElement;
      if (result.kind === "reorder") {
        void revealTab(result.id, focused);
      } else {
        // F6 で移った見出しなどが本文の差し替えで消える前に、本文領域へ戻す。
        const root = workspaceStore.root(paneId);
        if (root && root !== focused && root.contains(focused)) root.focus({ preventScroll: true });
      }
      timer = setTimeout(() => {
        if (workspaceStore.activePaneId !== paneId || tabStore.activeTabId !== selected) return;
        const tabs = tabStore.tabs;
        const index = tabs.findIndex((tab) => tab.id === result.id);
        if (index < 0) return;
        if (result.kind === "reorder") {
          spoken = result.message;
        } else if (tabs.length > 1) {
          const panes = workspaceStore.paneIds;
          const pane =
            panes.length === 1 ? undefined : panes[0] === paneId ? m.split.left : m.split.right;
          spoken = m.tabs.switched(tabs[index].title, index + 1, tabs.length, pane);
        }
      }, ANNOUNCE_DELAY_MS);
    });
    return () => {
      unsubscribe();
      deactivate();
      clearTimeout(timer);
      releaseContextMenu();
    };
  });

  async function revealTab(id: string, focused: Element | null) {
    await tick();
    if (!bar?.isConnected) return;
    // keyed each で移動したボタンのフォーカスが外れた場合だけ復帰する。
    if (
      focused instanceof HTMLElement &&
      bar.contains(focused) &&
      document.activeElement === document.body
    )
      focused.focus({ preventScroll: true });
    const tab = [...bar.querySelectorAll<HTMLElement>("[data-tab-id]")].find(
      (element) => element.dataset.tabId === id
    );
    if (!tab) return;
    // タブ名を先に見せ、列に入りきらないときだけ操作中のボタンまで補正する。
    revealInBar(tab);
    const active = document.activeElement;
    if (active && tab.contains(active)) revealInBar(active);
  }

  function revealInBar(element: Element) {
    const rect = element.getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    if (rect.left < bounds.left) bar.scrollLeft -= Math.ceil(bounds.left - rect.left);
    else if (rect.right > bounds.right) bar.scrollLeft += Math.ceil(rect.right - bounds.right);
  }

  function revealSelection() {
    if (pointerSession || !bar.clientWidth) return;
    // 選択せずに別の操作をたどっているときは、キーの移動先を優先する。
    const focused = bar.querySelector("button:focus-visible");
    const target = focused?.closest("[data-tab-id]") ?? focused ?? bar.querySelector(".active-tab");
    if (target) revealInBar(target);
  }

  // 手動の横送りや本文の更新では選択タブに戻さない。
  const activeIndex = $derived(
    split ? tabStore.tabs.findIndex((tab) => tab.id === tabStore.activeTabId) : -1
  );
  let previousTabId: string | null = null;
  $effect(() => {
    const switched = previousTabId !== tabStore.activeTabId;
    previousTabId = tabStore.activeTabId;
    if (activeIndex < 0) return;
    const tab = bar.querySelector<HTMLElement>(".active-tab");
    if (!tab) return;

    // 列内（＋を含む）からの切り替えだけを対象にし、移動元に操作を戻さない。
    if (switched && bar.contains(document.activeElement)) {
      const activePane = untrack(() => workspaceStore.activePaneId);
      if (activePane !== paneId) {
        workspaceStore.root(activePane)?.focus({ preventScroll: true });
      } else if (!tab.contains(document.activeElement)) {
        tab
          .querySelector<HTMLButtonElement>("[data-tab-drag-handle]")
          ?.focus({ preventScroll: true });
      }
    }
    revealSelection();
  });

  // 順序だけの変更では監視を作り直さない。初回通知で並べ替え先を隠すのを防ぐ。
  $effect(() => {
    if (!split || !tabStore.activeTabId || typeof ResizeObserver === "undefined") return;
    const tab = bar.querySelector<HTMLElement>(".active-tab");
    if (!tab) return;
    const observer = new ResizeObserver(revealSelection);
    observer.observe(bar);
    observer.observe(tab);
    return () => observer.disconnect();
  });

  type PointerSession = {
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    element: HTMLElement;
  };

  let pointerSession: PointerSession | null = null;
  let pressed: { pointerId: number; button: HTMLButtonElement } | null = null;
  let draggedId = $state<string | null>(null);
  let dropTargetId = $state<string | null>(null);
  let dropPosition = $state<"before" | "after">("before");
  let suppressClickId: string | null = null;

  function clearPointerState() {
    pointerSession = null;
    draggedId = null;
    dropTargetId = null;
  }

  function inside(button: HTMLButtonElement, event: PointerEvent) {
    const { left, top, right, bottom } = button.getBoundingClientRect();
    return (
      event.clientX >= left &&
      event.clientX < right &&
      event.clientY >= top &&
      event.clientY < bottom
    );
  }

  // WebView2 は余白へのタッチを近くのボタンに送り、click の座標も補正する。
  // キーや支援技術による実行では押下位置を要求しない。
  function acceptsClick(event: MouseEvent) {
    if (!(event instanceof PointerEvent) || !event.pointerType || event.detail === 0) return true;
    const start = pressed;
    pressed = null;
    return start?.pointerId === event.pointerId && start.button === event.currentTarget;
  }

  function handlePointerDown(event: PointerEvent, id: string) {
    if (event.button !== 0 || !event.isPrimary) return;
    pressed = null;
    const button = (event.target as Element).closest("button");
    if (!button || !inside(button, event)) {
      event.preventDefault();
      return;
    }
    pressed = { pointerId: event.pointerId, button };
    if (!button.hasAttribute("data-tab-drag-handle")) return;
    const element = event.currentTarget as HTMLElement;
    pointerSession = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      element,
    };
    if (typeof element.setPointerCapture === "function") {
      element.setPointerCapture(event.pointerId);
    }
  }

  function tabElementAtPoint(clientX: number, clientY: number): HTMLElement | null {
    const fromPoint =
      typeof document.elementFromPoint === "function"
        ? document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-tab-id]")
        : null;
    if (fromPoint) return fromPoint;
    return (
      [...document.querySelectorAll<HTMLElement>("[data-tab-id]")].find((element) => {
        const rect = element.getBoundingClientRect();
        return (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        );
      }) ?? null
    );
  }

  function scrollTabBarAtEdge(source: HTMLElement, clientX: number) {
    const bar = source.parentElement;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    if (clientX < rect.left + 24) bar.scrollLeft -= 12;
    else if (clientX > rect.right - 24) bar.scrollLeft += 12;
  }

  function handlePointerMove(event: PointerEvent) {
    const session = pointerSession;
    if (!session || session.pointerId !== event.pointerId) return;
    if (!draggedId) {
      const distance = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
      if (distance < DRAG_THRESHOLD_PX) return;
      draggedId = session.id;
    }
    event.preventDefault();
    scrollTabBarAtEdge(session.element, event.clientX);
    const targetElement = tabElementAtPoint(event.clientX, event.clientY);
    const targetId = targetElement?.dataset.tabId;
    const dragged = tabStore.tabs.find((tab) => tab.id === session.id);
    const target = tabStore.tabs.find((tab) => tab.id === targetId);
    if (!targetElement || !dragged || !target || dragged.id === target.id) {
      dropTargetId = null;
      return;
    }
    if (!!dragged.pinned !== !!target.pinned) {
      dropTargetId = null;
      return;
    }
    const rect = targetElement.getBoundingClientRect();
    dropTargetId = target.id;
    dropPosition = event.clientX < rect.left + rect.width / 2 ? "before" : "after";
  }

  function handlePointerUp(event: PointerEvent) {
    if (pressed?.pointerId === event.pointerId && !inside(pressed.button, event)) pressed = null;
    const session = pointerSession;
    if (!session || session.pointerId !== event.pointerId) return;
    if (draggedId) {
      event.preventDefault();
      if (dropTargetId) tabStore.moveRelative(draggedId, dropTargetId, dropPosition);
      suppressClickId = session.id;
      setTimeout(() => {
        if (suppressClickId === session.id) suppressClickId = null;
      }, 0);
    } else {
      // pointer capture中はWebView2が後続clickを内側のbuttonへ配送しない場合があるため、
      // ドラッグに移行しなかった操作はpointerup時点で確実にタブ切替として扱う。
      activateTab(session.id);
    }
    if (typeof session.element.releasePointerCapture === "function") {
      try {
        session.element.releasePointerCapture(event.pointerId);
      } catch {
        // pointer captureが既に失われている場合は状態のクリアだけを行う
      }
    }
    clearPointerState();
  }

  function activateTab(id: string) {
    if (suppressClickId === id) {
      suppressClickId = null;
      return;
    }
    workspaceStore.activate(paneId);
    // 手動で横に送った後、同じ名前を押し直しても選択 ID は変化しない。
    if (split && id === tabStore.activeTabId) void revealTab(id, null);
    tabStore.setActive(id);
  }

  let currentMenu: Menu | undefined;

  function releaseContextMenu() {
    void currentMenu
      ?.close()
      .catch((error) => console.error("タブメニューの解放に失敗しました:", error));
    currentMenu = undefined;
  }

  function handleMenuKey(event: KeyboardEvent, id: string) {
    if (
      event.key !== "F10" ||
      !event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing ||
      event.defaultPrevented
    )
      return;
    event.preventDefault();
    if (event.repeat) return;
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    void showContextMenu(id, new LogicalPosition(bounds.left, bounds.bottom));
  }

  async function showContextMenu(id: string, position?: LogicalPosition) {
    const tab = tabStore.tabs.find((candidate) => candidate.id === id);
    if (!tab) return;
    const index = tabStore.tabs.findIndex((candidate) => candidate.id === id);
    const hasClosableOther = tabStore.tabs.some(
      (candidate) => candidate.id !== id && !candidate.pinned
    );
    const hasClosableRight = tabStore.tabs.slice(index + 1).some((candidate) => !candidate.pinned);

    try {
      const moves = tabMoves.map((move) => ({
        text: m.tabs[move],
        enabled: canReorderTab(move, paneId, id),
        action: () => reorderTab(move, paneId, id),
      }));
      // 子項目もメニューと一緒に生成・解放し、開くたびに個別のリソースを残さない。
      const items: (MenuItemOptions | SubmenuOptions)[] = [
        { text: tab.pinned ? m.tabs.unpin : m.tabs.pin, action: () => tabStore.togglePin(id) },
        { text: m.tabs.reorder, enabled: moves.some((move) => move.enabled), items: moves },
      ];
      if (workspaceStore.paneIds.length === 2)
        items.push(
          { text: openOtherPaneLabel(paneId), action: () => copyTabToOther(paneId, id) },
          { text: moveOtherPaneLabel(paneId), action: () => moveTabToOther(paneId, id) }
        );
      if (!tab.pinned)
        items.push({ text: m.tabs.close, action: () => void tabStore.closeAndUnwatch(id) });
      if (hasClosableOther)
        items.push({ text: m.tabs.closeOthers, action: () => void tabStore.closeOthers(id) });
      if (hasClosableRight)
        items.push({ text: m.tabs.closeToRight, action: () => void tabStore.closeToRight(id) });
      if (tabStore.canReopenClosedTab)
        items.push({ text: m.tabs.reopenClosed, action: () => void reopenRecentlyClosedTab() });
      const menu = await Menu.new({ items });
      if (!bar?.isConnected) {
        await menu.close();
        return;
      }
      // popup の完了時点では操作中の場合があるため、前回のメニューをここで解放する。
      releaseContextMenu();
      currentMenu = menu;
      await menu.popup(position);
    } catch (error) {
      console.error("タブメニューの表示に失敗しました:", error);
    }
  }
</script>

<span class="sr-only" role="status" aria-atomic="true" lang={i18n.locale} data-tab-status
  >{spoken}</span
>
<div
  bind:this={bar}
  class="flex h-[38px] shrink-0 items-stretch overflow-x-auto print:hidden"
  class:split
>
  {#each tabStore.tabs as tab, index (tab.id)}
    {@const path = tab.displayPath ?? tab.path}
    {@const location = locations[index]}
    {@const description = barId + "-location-" + index}
    <div
      class="flex min-w-0 max-w-[220px] shrink-0 items-center gap-1 border-r pr-1.5"
      class:active-tab={tab.id === tabStore.activeTabId}
      class:bg-background={tab.id === tabStore.activeTabId}
      class:text-muted-foreground={tab.id !== tabStore.activeTabId}
      class:opacity-50={draggedId === tab.id}
      class:ring-1={dropTargetId === tab.id}
      class:ring-primary={dropTargetId === tab.id}
      class:cursor-grabbing={draggedId === tab.id}
      data-tab-id={tab.id}
      onfocusin={(event) => {
        const target = event.target;
        if (target instanceof HTMLButtonElement && target.matches(":focus-visible"))
          revealInBar(split ? event.currentTarget : target);
      }}
      onpointerdown={(event) => handlePointerDown(event, tab.id)}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerUp}
      onpointercancel={(event) => {
        if (pressed?.pointerId === event.pointerId) pressed = null;
        if (pointerSession?.pointerId === event.pointerId) clearPointerState();
      }}
      onlostpointercapture={() => {
        if (pointerSession?.id === tab.id) clearPointerState();
      }}
      oncontextmenu={(event) => {
        event.preventDefault();
        void showContextMenu(tab.id);
      }}
      role="group"
      aria-label={tab.title}
    >
      <button
        class="flex h-full min-w-0 flex-1 cursor-grab items-center gap-1 px-0.5 text-left text-[13px] hover:text-heading"
        aria-current={tab.id === tabStore.activeTabId ? "page" : undefined}
        class:text-muted-foreground={tab.status === "deleted"}
        data-tab-drag-handle
        onkeydown={(event) => handleMenuKey(event, tab.id)}
        onclick={(event) => {
          if (acceptsClick(event)) activateTab(tab.id);
        }}
        aria-label={tab.title}
        aria-describedby={location ? description : undefined}
      >
        {#if tab.status === "deleted"}
          <X size={14} class="text-destructive" />
        {:else}
          <span class="file-icon">
            <FileText size={14} class={tab.id === tabStore.activeTabId ? "text-primary" : ""} />
          </span>
        {/if}
        <FileName name={tab.title} {path} />
      </button>
      <button
        class="icon-button tab-pin h-6 w-6"
        class:pinned={tab.pinned}
        onclick={(event) => {
          if (!acceptsClick(event)) return;
          tabStore.togglePin(tab.id);
          if (event.detail === 0) void revealTab(tab.id, event.currentTarget);
        }}
        aria-label={tab.pinned ? m.tabs.unpin : m.tabs.pin}
        title={tab.pinned ? m.tabs.unpin : m.tabs.pin}
      >
        {#if tab.pinned}
          <PinOff size={14} class="text-foreground" />
        {:else}
          <Pin size={14} />
        {/if}
      </button>
      {#if !tab.pinned}
        <button
          class="icon-button h-6 w-6"
          onclick={(event) => {
            if (acceptsClick(event)) void tabStore.closeAndUnwatch(tab.id);
          }}
          aria-label={m.tabs.close}
          title={m.tabs.close}
        >
          <X size={14} />
        </button>
      {/if}
      {#if location}<span id={description} hidden>{location}</span>{/if}
    </div>
  {/each}

  <button
    class="icon-button mx-1 self-center"
    title={m.common.openFile + " (Ctrl+O)"}
    aria-label={m.common.openFile}
    onclick={() => {
      workspaceStore.activate(paneId);
      runCommand("file.open");
    }}
  >
    <Plus size={16} />
  </button>
</div>

<style>
  @media screen {
    .split {
      container: tab-bar / inline-size;
    }
    .split [data-tab-id] {
      max-width: min(100%, 220px);
    }
    /* 狭い列では通常アイコンと間隔の 18px を先に縮め、名前の末尾を残す。 */
    @container tab-bar (width < 220px) {
      [data-tab-drag-handle]:has(.file-icon) {
        gap: 0;
      }
      .file-icon {
        container: file-icon / inline-size;
        width: 18px;
      }
      .file-icon + :global(span) {
        flex-shrink: 0;
        max-width: 100%;
      }
    }
    @container file-icon (width < 18px) {
      .file-icon :global(svg) {
        visibility: hidden;
      }
    }
    .active-tab {
      position: relative;
    }
    .active-tab::after {
      content: "";
      position: absolute;
      inset: 0 0 auto;
      border-top: 2px solid hsl(var(--primary));
      pointer-events: none;
    }
    .split .active-tab::after {
      inset: auto 0 0;
    }
    /* 上下のペイン線・選択線を避け、左右は名前のための幅を保つ。 */
    [data-tab-drag-handle]:focus-visible {
      position: relative;
      outline: none;
    }
    [data-tab-drag-handle]:focus-visible::after {
      content: "";
      position: absolute;
      inset: 4px 0;
      border: 2px solid hsl(var(--ring));
      pointer-events: none;
    }
    [data-tab-id] .icon-button:focus-visible {
      outline-offset: -4px;
    }
    .tab-pin {
      position: relative;
    }
    .tab-pin.pinned {
      background-color: hsl(var(--accent));
    }
    :global(.pane-active) [data-tab-id]:not(.active-tab) .tab-pin.pinned {
      background-color: hsl(var(--background));
    }
    .tab-pin::before {
      content: "";
      position: absolute;
      left: -2px;
      height: 16px;
      border-left: 1px solid currentColor;
      pointer-events: none;
    }
  }
  @media screen and (forced-colors: active) {
    [data-tab-drag-handle]:focus-visible::after {
      border-color: Highlight;
    }
    .active-tab::after {
      border-color: CanvasText;
    }
  }
</style>
