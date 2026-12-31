<script lang="ts">
  import "$lib/markdown/body.css";
  import { onDestroy, untrack } from "svelte";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { message } from "@tauri-apps/plugin-dialog";
  import { invoke } from "@tauri-apps/api/core";
  import { tabStore as sharedtabStore } from "$lib/stores/tab.svelte";
  import { contentStore } from "$lib/stores/content.svelte";
  import { documentDigest } from "$lib/document-digest";
  import { settingsStore } from "$lib/stores/settings.svelte";
  import { DEFAULT_READING_LAYOUT } from "$lib/reading-layout";
  import { explorerStore } from "$lib/stores/explorer.svelte";
  import { tocStore as sharedtocStore } from "$lib/stores/toc.svelte";
  import { readingStatsStore as sharedreadingStatsStore } from "$lib/stores/reading-stats.svelte";
  import { frontmatterStore as sharedfrontmatterStore } from "$lib/stores/frontmatter.svelte";
  import { createMarkdownRenderSession } from "$lib/markdown/engine";
  import { computeReadingStats } from "$lib/markdown/reading-stats";
  import { viewerPlugins } from "$lib/plugins";
  import { setupCodeCopy } from "$lib/markdown/code-copy";
  import { setCodeLineNumbers } from "$lib/markdown/code-line-numbers";
  import { setupTableScroll } from "$lib/markdown/table-scroll";
  import {
    localizeExpandButtons,
    setupImageLightboxTrigger,
  } from "$lib/markdown/image-lightbox-trigger";
  import { setupLinkPreviewTrigger } from "$lib/actions/link-preview";
  import { historyStore, documentIdentity } from "$lib/stores/history.svelte";
  import { mountReadingView } from "$lib/actions/reading-view";
  import { cancelSettingsFocus } from "$lib/actions/settings-reading-focus";
  import { readingPositionStore } from "$lib/stores/reading-position.svelte";
  import { decodeHeadingAnchor } from "$lib/markdown/heading-anchor";
  import { namespaceViewDom } from "$lib/markdown/view-dom";
  import {
    captureOpenTarget,
    captureOtherTarget,
    navigateOpenedAnchor,
  } from "$lib/actions/workspace-actions";
  import { buildToc, scrollToAnchor } from "$lib/markdown/toc-dom";
  import { interceptPreviewLink } from "$lib/markdown/preview-links";
  import { applyIntrinsicImageSize, hydrateLocalImages } from "$lib/markdown/local-images";
  import {
    approveLargeMarkdownFullRender,
    openMarkdownFile,
    openSourceMarkdown,
  } from "$lib/actions/file-actions";
  import { authorizePath } from "$lib/actions/security";
  import { showViewerContextMenu } from "$lib/actions/context-menu";
  import { lightboxStore } from "$lib/stores/lightbox.svelte";
  import { hasFocusTrap } from "$lib/actions/focus-trap";
  import { closeSearchAndFocus } from "$lib/actions/document-focus";
  import { searchStore as sharedsearchStore } from "$lib/stores/search.svelte";
  import {
    clearHighlights,
    setCurrentMatch,
    watchSearchLinks,
  } from "$lib/markdown/search-highlight";
  import { searchPage } from "$lib/markdown/search-results";
  import { saveSettings } from "$lib/settings-store";
  import { referenceCopyFeedbackStore } from "$lib/stores/reference-copy.svelte";
  import SearchBar from "./SearchBar.svelte";
  import SafeModeView from "./SafeModeView.svelte";
  import SourceView from "./SourceView.svelte";
  import MetadataSummary from "./MetadataSummary.svelte";
  import { documentAnchorStore as shareddocumentAnchorStore } from "$lib/stores/document-anchor.svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  import {
    EXTERNAL_IMAGES_BLOCKED_EVENT,
    protectExternalImages,
  } from "$lib/markdown/external-images";
  import {
    subscribeExternalImageApprovals,
    approveExternalImagesForDocument,
    mayLoadExternalImages,
  } from "$lib/stores/external-image-permission";
  import {
    documentKey,
    nativeDocumentPath,
    resolveDocumentTarget,
    resolveLocalPath,
  } from "$lib/document-sources";
  import type { DocumentRef } from "$lib/types";
  import {
    sessionUiStateStore,
    shouldRestoreScroll,
    type ScrollViewMode,
  } from "$lib/stores/session-ui-state.svelte";

  import { workspaceStore } from "$lib/stores/workspace.svelte";

  let { paneId = workspaceStore.activePaneId }: { paneId?: string } = $props();
  const tabStore = untrack(() => sharedtabStore.forPane(paneId));
  const tocStore = untrack(() => sharedtocStore.forPane(paneId));
  const frontmatterStore = untrack(() => sharedfrontmatterStore.forPane(paneId));
  const readingStatsStore = untrack(() => sharedreadingStatsStore.forPane(paneId));
  const history = untrack(() => historyStore.forPane(paneId));
  const searchStore = untrack(() => sharedsearchStore.forPane(paneId));
  const documentAnchorStore = untrack(() => shareddocumentAnchorStore.forPane(paneId));

  const m = $derived(i18n.m);
  let headingReminder = $state("");

  $effect(() => {
    // 以前のペイン名を別の言語で再通知しない。
    void i18n.locale;
    headingReminder = "";
  });

  function onHeadingReminder(id: string | null) {
    if (!id) {
      // タブの切り替えで見出しを取り除く最中にも blur が同期的に発生する。
      untrack(() => (headingReminder = ""));
      return;
    }
    const name = tocStore.headings.find((heading) => heading.id === id)?.text;
    if (!name) return;
    const panes = workspaceStore.paneIds;
    const pane = panes[0] === paneId ? m.split.left : m.split.right;
    headingReminder = panes.length > 1 ? m.toc.arrival(pane, name) : name;
  }

  const renderSession = createMarkdownRenderSession();
  const renderMarkdown = renderSession.render;
  const cancelMarkdownRender = renderSession.cancel;
  let contentEl: HTMLElement = $state()!;
  $effect(() => {
    const root = contentEl;
    workspaceStore.setRoot(paneId, root);
    if (!root) return;
    const onImagesBlocked = (event: Event) => {
      externalImageCount += (event as CustomEvent<number>).detail;
    };
    root.addEventListener(EXTERNAL_IMAGES_BLOCKED_EVENT, onImagesBlocked);
    return () => {
      cancelSettingsFocus(root);
      root.removeEventListener(EXTERNAL_IMAGES_BLOCKED_EVENT, onImagesBlocked);
      workspaceStore.setRoot(paneId, undefined);
    };
  });
  let renderedHtml = $state("");
  let simpleDocument = $state(false);
  let renderError = $state<string | null>(null);
  let renderRetry = $state(0);
  let isLoading = $state(false);
  let currentMarks: HTMLElement[] = []; // 検索ハイライトの現在のmark要素（他のimperativeなDOMハンドルと同様、通常変数）
  let currentMarkedElement: HTMLElement | null = null;
  let matchLines: number[] = [];
  let searchScrollTimer: ReturnType<typeof setTimeout> | undefined;
  let searchGeneration = 0;
  let renderGeneration = 0;
  let externalImageCount = $state(0);
  let externalImageApprovalVersion = $state(0);

  const stopImageApprovals = subscribeExternalImageApprovals(() => externalImageApprovalVersion++);

  // $state にすると $effect 内で変更時に再トリガーされ Mermaid が競合するため通常変数にする
  let prevViewKey: string | null = null;
  let navigationVersion = 0;
  let searchInterruption = $state(0);
  let anchorFrame: number | undefined;
  let handledScrollRestoreVersion = 0;
  let observer: IntersectionObserver | null = null;
  // プラグインのDOM後処理（遅延Mermaid等）のクリーンアップ関数
  let cleanupPluginPostRender: (() => void)[] = [];
  // コードコピーのクリーンアップ関数
  let cleanupCodeCopy: (() => void) | null = null;
  let tables: ReturnType<typeof setupTableScroll>;
  // 画像ライトボックストリガーのクリーンアップ関数
  let cleanupImageLightbox: (() => void) | null = null;
  let cleanupLinkPreview: (() => void) | null = null;
  let cleanupLocalImages: (() => void) | null = null;
  $effect(() => {
    const request = documentAnchorStore.pending;
    if (!request) return;
    if (
      !request.valid() ||
      request.tabId !== activeTab?.id ||
      request.path !== activeTab.path ||
      request.mode !== scrollViewMode ||
      renderError
    ) {
      documentAnchorStore.clear();
      return;
    }
    if (isLoading || !contentEl) return;
    documentAnchorStore.clear();
    if (!renderedHtml && !isSafeMode && !isSourceMode) return;
    const anchor = decodeHeadingAnchor(request.anchor);
    const generation = renderGeneration;
    if (anchorFrame !== undefined) cancelAnimationFrame(anchorFrame);
    anchorFrame = requestAnimationFrame(() => {
      anchorFrame = undefined;
      if (
        request.valid() &&
        generation === renderGeneration &&
        activeTab?.id === request.tabId &&
        request.mode === scrollViewMode
      ) {
        readingPositionStore.interrupt(paneId);
        scrollToAnchor(
          contentEl,
          tocStore.headings.find((heading) => heading.referenceId === anchor)?.id ?? anchor
        );
      }
    });
  });

  const activeTab = $derived(tabStore.tabs.find((t) => t.id === tabStore.activeTabId));
  const activeContent = $derived(activeTab ? contentStore.get(activeTab.path) : undefined);
  const isSafeMode = $derived((activeTab?.renderMode ?? "full") === "safe");
  const isSourceMode = $derived(!isSafeMode && (activeTab?.viewMode ?? "rendered") === "source");
  const scrollViewMode = $derived<ScrollViewMode>(
    isSafeMode ? "safe" : isSourceMode ? "source" : "rendered"
  );
  // レンダラーのON/OFFのみレンダリングに影響する。settingsStore.settings全体を
  // effect内で直接読むと、パネル幅などレンダリングに無関係な変更でも再レンダリングが
  // 走ってしまう（isLoading切り替えでスクロール位置が失われる）ため、$derivedの
  // 値変更検知（不変なら再通知しない性質）を挟んで依存範囲を絞る。renderersオブジェクトは
  // トグル時のみ新しい参照になるため、参照の同一性がそのまま変更検知として機能する。
  const rendererSettings = $derived(settingsStore.settings.renderers);
  const layoutOverride = $derived(activeTab?.mermaidLayout);
  const layout = $derived(layoutOverride ?? settingsStore.settings.mermaidLayout);
  const codeTheme = $derived(settingsStore.settings.codeTheme);
  const showLineNumbers = $derived(settingsStore.settings.showLineNumbers);
  // 行番号だけでは本文を差し替えない。描画待ちの間に変更された場合も最新の値を使う。
  $effect(() => {
    if (!contentEl || isLoading || !renderedHtml || isSourceMode || isSafeMode) return;
    setCodeLineNumbers(contentEl, showLineNumbers);
  });
  const externalImagePolicy = $derived(settingsStore.settings.externalImagePolicy);
  const contentZoom = $derived(settingsStore.settings.contentZoom);
  const readingLayout = $derived(
    scrollViewMode === "rendered" ? settingsStore.settings.readingLayout : DEFAULT_READING_LAYOUT
  );
  const spacedLines = $derived(readingLayout.lineHeight !== DEFAULT_READING_LAYOUT.lineHeight);
  const spacedLetters = $derived(
    readingLayout.letterSpacing !== DEFAULT_READING_LAYOUT.letterSpacing
  );

  // 同じ段落高のまま一致箇所だけが次行に続く場合は ResizeObserver では検知できない。
  let measureSearchLinks: (() => void) | undefined;
  $effect(() => {
    void readingLayout;
    void contentZoom;
    measureSearchLinks?.();
  });

  let previousZoom = untrack(() => contentZoom);
  // ペインの外寸が同じでも折り返しが変わる。旧 DOM で取得し、次のフレームで補正する。
  $effect.pre(() => {
    void readingLayout;
    const zoomChanged = contentZoom !== previousZoom;
    previousZoom = contentZoom;
    untrack(() => {
      const view = readingPositionStore.active(paneId);
      if (view?.mode === "rendered") view.reflow(zoomChanged ? "zoom" : "layout");
    });
  });

  const restoreVersion = $derived(activeTab ? sessionUiStateStore.restoreVersion(activeTab.id) : 0);
  $effect.pre(() => {
    readingPositionStore.select(paneId, activeTab?.id);
  });

  function cancelNavigation(source?: "search") {
    navigationVersion++;
    // 本文の手動移動は、入力欄にフォーカスが残っていても移動・通知の予約を取り消す。
    if (source !== "search") searchInterruption = navigationVersion;
    documentAnchorStore.clear();
    clearTimeout(searchScrollTimer);
    if (anchorFrame !== undefined) cancelAnimationFrame(anchorFrame);
    anchorFrame = undefined;
  }

  let renderedDigest: string | undefined;

  function trackReading(images?: Promise<unknown>) {
    const tab = activeTab;
    const content = activeContent;
    const mode = scrollViewMode;
    if (!tab || !content) return;
    // 復元値だけが後から届いた場合、同じ DOM の画像取得や図の描画を中止しない。
    $effect(() => {
      const key = `${tab.id}:${mode}`;
      const restore = shouldRestoreScroll(
        key,
        prevViewKey,
        restoreVersion !== handledScrollRestoreVersion
      );
      prevViewKey = key;
      handledScrollRestoreVersion = restoreVersion;
      const generation = renderGeneration;
      return untrack(() =>
        mountReadingView({
          root: contentEl,
          paneId,
          tab,
          mode,
          outline: content.safeOutline,
          images,
          revision: contentStore.revision(tab.path),
          digest: mode === "rendered" && content.raw ? renderedDigest : undefined,
          reset: restore,
          current: () =>
            (mode !== "rendered" || generation === renderGeneration) &&
            workspaceStore.hasPane(paneId) &&
            activeTab?.id === tab.id &&
            activeContent === content &&
            scrollViewMode === mode &&
            !isLoading &&
            !renderError,
          onNavigate: cancelNavigation,
          onHeadingReminder,
          stopPendingSearch: () => {
            if (searchStore.open) cancelSearchMove("pending");
          },
        })
      );
    });
  }

  function cleanupDomEnhancements() {
    observer?.disconnect();
    observer = null;
    for (const cleanup of cleanupPluginPostRender) cleanup();
    cleanupPluginPostRender = [];
    cleanupCodeCopy?.();
    cleanupCodeCopy = null;
    tables?.destroy();
    tables = undefined;
    cleanupImageLightbox?.();
    cleanupImageLightbox = null;
    cleanupLinkPreview?.();
    cleanupLinkPreview = null;
    cleanupLocalImages?.();
    cleanupLocalImages = null;
  }

  async function requestFullRender() {
    if (!activeTab) return;
    const target = { id: activeTab.id, path: activeTab.path };
    if (await approveLargeMarkdownFullRender(target.path)) {
      const current = tabStore.tabs.find((tab) => tab.id === target.id);
      if (current?.path === target.path) {
        tabStore.updateTab(target.id, { renderMode: "full", viewMode: "rendered" });
      }
    }
  }

  function allowExternalImagesForCurrentDocument() {
    const path = activeTab?.path;
    if (!path) return;
    approveExternalImagesForDocument(path);
  }

  // 描画失敗時はビューが登録されない。同じ方向を再実行したときに描画からやり直す。
  $effect(() => {
    if (!renderError) return;
    const request = history.request;
    if (
      request &&
      !request.retry &&
      request.valid() &&
      activeTab &&
      request.documentId === documentIdentity(activeTab)
    )
      untrack(() => renderRetry++);
  });

  // コンテンツ・レンダラー設定変更時に再レンダリング
  $effect(() => {
    const generation = ++renderGeneration;
    cancelSettingsFocus(contentEl);
    void renderRetry;
    // 言語切替でも再レンダリングし、後処理（プラグインの実行時文言）へ新しいlocaleを渡す
    void i18n.locale;
    const raw = activeContent?.raw;
    const safeMode = isSafeMode;
    const sourceMode = isSourceMode;
    const tabPath = activeTab?.path ?? "";
    const imagePolicy = externalImagePolicy;
    void externalImageApprovalVersion;
    const renderOptions = {
      // レンダリング中の設定変更に影響されないようスナップショットを渡す
      renderers: { ...rendererSettings },
      codeTheme,
      showLineNumbers: false,
    };
    renderError = null;

    if (!raw || safeMode || sourceMode) {
      cancelMarkdownRender();
      isLoading = false;
      renderedHtml = "";
      externalImageCount = 0;
      tocStore.setSafeOutline(
        activeContent?.safeOutline ?? [],
        activeContent?.safeOutlineTruncated ?? false
      );
      readingStatsStore.set(null);
      frontmatterStore.set(null);
      return;
    }

    // Changing a tab's layout regenerates its placeholders and cancels the old post-render.
    void layout;
    void layoutOverride;
    isLoading = true;
    Promise.all([
      renderMarkdown(raw, renderOptions),
      documentDigest(activeContent).catch(() => undefined),
    ])
      .then(([result, hash]) => {
        if (generation !== renderGeneration) return;
        renderedDigest = hash;
        simpleDocument = !!result.simple;
        if (result.simple || mayLoadExternalImages(imagePolicy, tabPath)) {
          renderedHtml = result.html;
          externalImageCount = 0;
        } else {
          const protectedResult = protectExternalImages(result.html);
          renderedHtml = protectedResult.html;
          externalImageCount = protectedResult.blockedCount;
        }
        frontmatterStore.set(result.frontmatter);
        isLoading = false;
      })
      .catch((err) => {
        if (generation !== renderGeneration) return;
        cancelSettingsFocus(contentEl);
        console.error("[render] error:", err);
        renderedHtml = "";
        externalImageCount = 0;
        const request = history.request;
        if (request && activeTab && request.documentId === documentIdentity(activeTab))
          history.fail(request);
        renderError = m.viewer.renderError(err);
        isLoading = false;
      });
  });

  // DOM 更新後の後処理（isLoading も読んで、ローディング完了時に再トリガーされるようにする）
  $effect(() => {
    const html = renderedHtml;
    const loading = isLoading;
    const tab = activeTab;
    const safeMode = isSafeMode;
    const sourceMode = isSourceMode;
    if (!contentEl) return;

    if (safeMode || sourceMode) {
      cleanupDomEnhancements();

      currentMarks = [];
      currentMarkedElement = null;
      namespaceViewDom(contentEl, `view-${paneId}`);
      tocStore.setSafeOutline(
        (activeContent?.safeOutline ?? []).map((heading) => ({
          ...heading,
          id: `view-${paneId}-${heading.id}`,
        })),
        activeContent?.safeOutlineTruncated ?? false
      );
      tocStore.setActiveId(null);
      readingStatsStore.set(null);
      frontmatterStore.set(null);
      if (safeMode) {
        searchStore.setResult(0, null);
        untrack(() => searchStore.setResults([], false));
      }

      return trackReading();
    }

    // 空の文書も履歴の移動先になる。DOM 拡張は不要だが位置とフォーカスを確定する。
    if (loading || !html) {
      // 読み込み表示に替わった時点で、前の本文と拡大表示の関連を外す。
      cleanupDomEnhancements();
      if (!html) {
        tocStore.setHeadings([]);
        readingStatsStore.set(null);
        frontmatterStore.set(null);
        if (!tab) prevViewKey = null;
        else if (!loading && activeContent && !renderError) return trackReading();
      }
      return;
    }

    // 見出しに ID を付与して TOC を構築
    const headings = buildToc(contentEl);
    namespaceViewDom(contentEl, `view-${paneId}`, { headingsOnly: simpleDocument });
    const headingElements = [...contentEl.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")];
    tocStore.setHeadings(
      headings.map((heading, index) => ({
        ...heading,
        referenceId: heading.id,
        // 本文内の他の要素と ID が競合したときも、分離後の実際の見出しを使う。
        id: headingElements[index].id,
      }))
    );
    readingStatsStore.set(computeReadingStats(contentEl));

    // IntersectionObserver でスクロール追随
    setupObserver(headingElements);

    // プラグインのDOM後処理（遅延Mermaid等）。前回分をクリーンアップしてから再セットアップ。
    // 無効なプラグインはfenceが動いておらずマーカー要素が存在しないため自然にno-opになる。
    // コンテキストはuntrackで読み、このエフェクトに不要な依存（設定変更での再実行）を足さない
    const postRenderGeneration = renderGeneration;
    const postRenderContext = untrack(() => ({
      mermaidLayout: { layout, forced: !!layoutOverride },
      document: tab?.document ?? null,
      source: tab?.source ?? null,
      filePath: tab?.path ?? null,
      rootPath: explorerStore.rootPath,
      respectGitignore: settingsStore.settings.respectGitignore,
      locale: i18n.locale,
      externalImagesAllowed: mayLoadExternalImages(
        settingsStore.settings.externalImagePolicy,
        tab?.path ?? ""
      ),
      onExternalImagesBlocked: (count: number) => {
        if (tab?.path === activeTab?.path && renderGeneration === postRenderGeneration) {
          externalImageCount += count;
        }
      },
    }));
    for (const cleanup of cleanupPluginPostRender) cleanup();
    cleanupPluginPostRender = viewerPlugins.flatMap((plugin) => {
      if (!plugin.postRender) return [];
      try {
        const cleanup = plugin.postRender(contentEl, postRenderContext);
        return cleanup ? [cleanup] : [];
      } catch (e) {
        console.warn(`plugin postRender error (${plugin.name}):`, e);
        return [];
      }
    });

    cleanupLinkPreview?.();
    cleanupLinkPreview =
      tab?.document && tab.source
        ? setupLinkPreviewTrigger(contentEl, {
            current: tab.document,
            sourceGeneration: tab.source.generation ?? 0,
          })
        : null;

    cleanupCodeCopy?.();
    cleanupCodeCopy = setupCodeCopy(contentEl, {
      copy: m.viewer.copyCode,
      copied: m.viewer.sourceCopied,
    });

    cleanupImageLightbox?.();
    cleanupImageLightbox = setupImageLightboxTrigger(contentEl);

    // 画像の固有サイズ反映と、ローカル画像のデータURL化（信頼ルート内チェックはRust側）
    applyIntrinsicImageSize(contentEl);
    cleanupLocalImages?.();
    const images =
      tab?.document && tab.source ? hydrateLocalImages(contentEl, tab.document, tab.source) : null;
    cleanupLocalImages = images?.cancel ?? null;
    // 分割時に同じ本文の後処理が再実行されても、元の表の横位置を保つ。
    if (!tables?.current()) {
      tables?.destroy();
      tables = setupTableScroll(contentEl, postRenderContext.locale, () =>
        readingPositionStore.active(paneId)?.interrupt()
      );
    }
    return trackReading(images?.done);
  });

  function canScrollToMatch() {
    return workspaceStore.activePaneId === paneId && !lightboxStore.open && !hasFocusTrap();
  }

  // 現在地マッチにクラス付けする。scroll=trueのときのみビューを動かす
  let handledNavVersion = 0;
  function markCurrentMatch(scroll: boolean, fromGlobal = false) {
    handledNavVersion = searchStore.navVersion;
    clearTimeout(searchScrollTimer);
    if (currentMarkedElement) setCurrentMatch(currentMarkedElement, false);
    const el = currentMarks[searchStore.currentIndex];
    currentMarkedElement = el ?? null;
    if (el) {
      setCurrentMatch(el, true);
      if (!isSourceMode)
        readingPositionStore.active(paneId)?.documentFocus.remember(() => currentMarkedElement);
      if (scroll && canScrollToMatch()) {
        readingPositionStore.active(paneId)?.stopSearchMove();
        // 本文の初回位置が確定するまで、同じ要求だけを待たせる。
        const move = () => {
          if (currentMarkedElement !== el || !el.isConnected || !canScrollToMatch()) return;
          const view = readingPositionStore.active(paneId);
          if (view?.scrollToMatch(el, fromGlobal) === "waiting")
            searchScrollTimer = setTimeout(move, 50);
        };
        searchScrollTimer = setTimeout(move, 50);
      }
    }
  }

  function selectClosestMarkToLine(line: number): void {
    if (currentMarks.length === 0) return;
    let bestIndex = 0;
    let minDiff = Infinity;
    for (let i = 0; i < currentMarks.length; i++) {
      const sourceLine = matchLines[i];
      if (!sourceLine) continue;
      const diff = Math.abs(sourceLine - line);
      if (diff < minDiff) {
        minDiff = diff;
        bestIndex = i;
      }
    }
    searchStore.setCurrentIndex(bestIndex);
  }

  function selectMarkForResult(resultIndex: number, line: number): void {
    const index = searchStore.results[resultIndex]?.markIndex;
    if (index !== undefined && currentMarks[index]) searchStore.setCurrentIndex(index);
    else selectClosestMarkToLine(line);
  }

  // 描画中に確定した語は同じ版の描画完了後に通知する。読み込み中かどうかは別に渡す。
  const searchView = $derived({
    id: activeTab?.id,
    content: activeContent,
    mode: scrollViewMode,
    searchInterruption,
  });
  // タブ切り替えだけによる再走査と区別する。effect の再実行を避けるため通常変数にする。
  let prevSearchQuery = "";
  let prevUseRegex = false;
  let prevSearchOpen = false;
  let pendingSearchMove:
    | {
        tabId: string;
        mode: ScrollViewMode;
        render: number;
        navigation: number;
        targetLine: number | null;
      }
    | undefined;

  // 語の確定を待つ間も、前の語の遅い完了で本文を動かさない。
  function cancelSearchMove(only?: "pending") {
    navigationVersion++;
    pendingSearchMove = undefined;
    clearTimeout(searchScrollTimer);
    readingPositionStore.active(paneId)?.stopSearchMove(only);
  }

  const deactivateNavigation = workspaceStore.onDeactivate((id) => {
    if (id !== paneId) return;
    if (searchStore.open) cancelSearchMove();
    else navigationVersion++;
  });

  // 検索語・正規表現モード・開閉・コンテンツ変更のたびに再走査
  // （上の後処理effectとは分離し、検索語入力のたびにスクロール復元やMermaid再セットアップが走らないようにする）
  $effect(() => {
    const generation = ++searchGeneration;
    const query = searchStore.query;
    const useRegex = searchStore.useRegex;
    const isOpen = searchStore.open;
    const loading = isLoading;
    const safeMode = isSafeMode;
    const sourceMode = isSourceMode;
    const rawForResults = activeContent?.raw ?? "";
    const tabId = activeTab?.id;
    const mode = scrollViewMode;
    void renderedHtml; // タブ切り替え・ファイル更新時に再走査するための依存

    // 検索条件自体（語句・正規表現モード・開閉）が変わった場合のみジャンプする。
    // タブ切り替えによる再走査では、既存のスクロール位置復元と競合しないよう
    // ハイライト・件数だけ更新しビューは動かさない。
    const searchParamsChanged =
      query !== prevSearchQuery || useRegex !== prevUseRegex || isOpen !== prevSearchOpen;
    prevSearchQuery = query;
    prevUseRegex = useRegex;
    prevSearchOpen = isOpen;

    // 描画待ちの間にタブを切り替えても、移動指示まで次の検索に渡さない。
    void searchStore.lineRequestVersion;
    const targetLine = untrack(() => searchStore.takeTargetLine());
    // 非操作時に確定した語へ、描画待ちの古い行指定や自動スクロールを引き継がない。
    if (
      !tabId ||
      safeMode ||
      !isOpen ||
      !query ||
      (!searchStore.scrollOnChange && targetLine === null)
    ) {
      pendingSearchMove = undefined;
    } else if (searchParamsChanged || targetLine !== null) {
      pendingSearchMove = {
        tabId,
        mode,
        render: renderGeneration,
        navigation: navigationVersion,
        targetLine,
      };
    } else if (
      pendingSearchMove &&
      (pendingSearchMove.tabId !== tabId ||
        pendingSearchMove.mode !== mode ||
        pendingSearchMove.render !== renderGeneration ||
        pendingSearchMove.navigation !== navigationVersion)
    ) {
      pendingSearchMove = undefined;
    }
    if (!contentEl || loading) return;
    const move =
      renderError === null && pendingSearchMove && untrack(canScrollToMatch)
        ? pendingSearchMove
        : undefined;
    pendingSearchMove = undefined;
    currentMarks = [];
    currentMarkedElement = null;

    if (safeMode || !isOpen || !query) {
      searchStore.setResult(0, null);
      untrack(() => searchStore.setResults([], false));
      return;
    }

    const searchRoot =
      renderError !== null
        ? null
        : sourceMode
          ? (contentEl.querySelector<HTMLElement>("[data-source-content]") ?? contentEl)
          : contentEl;

    const navigationAtSearch = navigationVersion;
    const controller = new AbortController();
    searchStore.beginSearch();
    void searchPage(searchRoot, rawForResults, query, useRegex, sourceMode, controller.signal).then(
      (result) => {
        if (generation !== searchGeneration || controller.signal.aborted) return;
        currentMarks = result.marks;
        if (searchRoot && !sourceMode)
          measureSearchLinks = watchSearchLinks(searchRoot, currentMarks, controller.signal);
        matchLines = result.lines;
        searchStore.setResult(
          currentMarks.length,
          result.error,
          result.truncated,
          result.sourceError
        );
        searchStore.setResults(
          result.results.items,
          result.results.truncated,
          result.fragmentLimited
        );

        untrack(() => {
          const shouldMove =
            !!move && navigationVersion === navigationAtSearch && canScrollToMatch();
          if (shouldMove && move.targetLine !== null) selectClosestMarkToLine(move.targetLine);
          markCurrentMatch(shouldMove, move?.targetLine != null);
        });
      }
    );

    return () => {
      searchGeneration++;
      clearTimeout(searchScrollTimer);
      readingPositionStore.active(paneId)?.stopSearchMove();
      controller.abort();
      measureSearchLinks = undefined;
      // 片方の Worker だけ先に完了した場合も、古い断片を残さない。
      if (searchRoot) clearHighlights(searchRoot, true);
      currentMarks = [];
      currentMarkedElement = null;
    };
  });

  // 一覧や全文検索の行指定で処理済みの選択は、次候補として再度移動しない。
  $effect(() => {
    if (searchStore.navVersion !== handledNavVersion) untrack(() => markCurrentMatch(true));
  });

  // 結果一覧のクリックは検索条件を変えず、指定行に最も近い既存markへ移動する。
  $effect(() => {
    void searchStore.resultSelectionVersion;
    const line = searchStore.selectedResultLine;
    if (line === null) return;
    selectMarkForResult(searchStore.selectedResultIndex, line);
    searchStore.clearSelectedResultLine();
    markCurrentMatch(true);
  });

  function setupObserver(els: HTMLElement[]) {
    observer?.disconnect();
    if (els.length === 0) return;

    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            tocStore.setActiveId(entry.target.id || null);
            return;
          }
        }
      },
      { rootMargin: "-5% 0% -80% 0%", threshold: 0 }
    );

    els.forEach((el) => observer!.observe(el));
  }

  // リンクのクリックをインターセプト
  async function handleClick(event: MouseEvent, forceOther = false) {
    const href = interceptPreviewLink(event);
    if (!href) return;

    if (href.startsWith("http://") || href.startsWith("https://")) {
      openUrl(href);
    } else if (href.startsWith("#")) {
      // アンカーリンク：同一ファイル内スクロール
      readingPositionStore.interrupt(paneId);
      scrollToAnchor(contentEl, href.slice(1), readingPositionStore.active(paneId)?.trackAnchor);
    } else {
      // ローカルファイルリンク（#フラグメントを含む可能性あり）
      const hashIdx = href.indexOf("#");
      const filePart = hashIdx > 0 ? href.slice(0, hashIdx) : href;
      const hash = hashIdx > 0 ? href.slice(hashIdx + 1) : "";
      const tab = activeTab;
      if (!tab?.document || !tab.source) return;
      const openOther = forceOther || event.shiftKey;
      const openTarget = openOther ? captureOtherTarget(paneId) : captureOpenTarget(paneId);
      const currentPath = tab.path;
      const navigation = navigationVersion;
      const view = readingPositionStore.active(paneId);
      let resolvedDocument = resolveDocumentTarget(tab.source, tab.document, filePart);
      if (resolvedDocument) {
        try {
          resolvedDocument = await invoke<DocumentRef>("resolve_source_document_link", {
            document: resolvedDocument,
          });
          if (activeTab?.id !== tab.id) return;
        } catch (err) {
          await message(m.dialog.openFileFailed(filePart, err), {
            title: m.common.error,
            kind: "error",
          });
          return;
        }
      }

      // 同一ファイルへのリンクはアンカースクロールのみ
      if (!openOther && resolvedDocument && documentKey(resolvedDocument) === currentPath && hash) {
        // リンク解決中に同じタブで別の場所へ移動した場合も、古い要求を破棄する。
        if (
          !openTarget.valid() ||
          navigation !== navigationVersion ||
          paneId !== workspaceStore.activePaneId ||
          !view ||
          view !== readingPositionStore.active(paneId)
        )
          return;
        readingPositionStore.interrupt(paneId);
        scrollToAnchor(contentEl, hash, view.trackAnchor);
        return;
      }

      if (resolvedDocument) {
        openSourceMarkdown(resolvedDocument, tab.source, undefined, openTarget)
          .then((opened) => {
            if (opened && hash) navigateOpenedAnchor(openTarget, hash);
          })
          .catch(async (err) => {
            await message(m.dialog.openFileFailed(resolvedDocument.path, err), {
              title: m.common.error,
              kind: "error",
            });
          });
        return;
      }

      // NativeSourceのルート外リンクだけは、従来どおり明示確認後に別NativeSourceとして開く。
      const nativePath = nativeDocumentPath(tab.source, tab.document);
      if (!nativePath || tab.source.kind !== "native") {
        await message(m.trust.rejected("アーカイブの外部へは移動できません"), {
          title: m.common.error,
          kind: "error",
        });
        return;
      }
      let resolved = resolveLocalPath(nativePath, filePart);

      // 信頼ルート外のリンクはRust側のネイティブ確認でのみ認可する。
      if (!(await invoke<boolean>("is_path_allowed", { path: resolved }))) {
        try {
          if (!(await authorizePath(resolved))) return;
        } catch (err) {
          await message(m.trust.rejected(err), {
            title: m.common.error,
            kind: "error",
          });
          return;
        }
      }

      const stat = await invoke<{ is_dir: boolean } | null>("stat_path", { path: resolved });
      if (stat?.is_dir) resolved = `${resolved.replace(/\/$/, "")}/index.md`;
      if (!openTarget.valid() || activeTab?.id !== tab.id) return;
      openMarkdownFile(resolved, openTarget)
        .then((opened) => {
          if (opened && hash) navigateOpenedAnchor(openTarget, hash);
        })
        .catch(async (err) => {
          await message(m.dialog.openFileFailed(resolved, err), {
            title: m.common.error,
            kind: "error",
          });
        });
    }
  }

  function handleContextMenu(event: MouseEvent) {
    const tab = tabStore.tabs.find((t) => t.id === tabStore.activeTabId);
    if (!tab?.path) return;
    void showViewerContextMenu({
      event,
      openOther: (event.target as Element)?.closest('a[href]:not([href^="http"]):not([href^="#"])')
        ? () => {
            if (activeTab?.id === tab.id && contentEl.contains(event.target as Node))
              void handleClick(event, true);
          }
        : undefined,
      contentEl,
      activeTab: {
        id: tab.id,
        path: tab.path,
        nativePath:
          tab.document && tab.source ? nativeDocumentPath(tab.source, tab.document) : null,
        canOpenExternalEditor: !!tab.source?.capabilities.externalEditor,
        title: tab.title,
        mermaidLayout: tab.mermaidLayout,
        document: tab.document,
        source: tab.source,
      },
      renderedHtml: !isLoading && renderError === null ? renderedHtml : null,
      renderMode: tab.renderMode ?? "full",
      viewMode: tab.viewMode ?? "rendered",
    });
  }

  // Ctrl+ホイールでコンテンツの文字サイズをズームする
  let zoomSaveTimer: ReturnType<typeof setTimeout>;
  function handleWheel(e: WheelEvent) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (e.deltaY < 0) settingsStore.zoomIn();
    else if (e.deltaY > 0) settingsStore.zoomOut();

    clearTimeout(zoomSaveTimer);
    zoomSaveTimer = setTimeout(() => saveSettings(), 300);
  }

  onDestroy(() => {
    deactivateNavigation();
    stopImageApprovals();
    renderGeneration++;
    searchGeneration++;
    cancelNavigation();
    cancelMarkdownRender();
    cleanupDomEnhancements();
    clearTimeout(zoomSaveTimer);
    clearTimeout(searchScrollTimer);
  });
</script>

<div
  class="print-expand relative min-h-0 flex-1 flex-col"
  class:flex={!!activeTab}
  class:hidden={!activeTab}
>
  {#if activeContent && !isLoading && !isSourceMode && !isSafeMode}
    <MetadataSummary raw={activeContent.raw} />
  {/if}
  {#if searchStore.open}
    {#if isSafeMode}
      <div class="flex items-center justify-between border-b px-3 py-2 text-sm" role="status">
        <span>{m.viewer.safeModeSearchUnavailable}</span>
        <button
          type="button"
          class="rounded px-2 py-1 hover:bg-muted"
          onclick={() => closeSearchAndFocus(paneId)}>{m.common.close}</button
        >
      </div>
    {:else}
      <SearchBar {paneId} view={searchView} loading={isLoading} onEdit={cancelSearchMove} />
    {/if}
  {/if}

  {#if externalImagePolicy === "ask" && externalImageCount > 0 && !isSafeMode && !isSourceMode}
    <div
      class="flex items-center justify-between gap-4 border-b bg-muted/50 px-4 py-2 text-sm"
      role="status"
    >
      <span>{m.viewer.externalImagesBlocked(externalImageCount)}</span>
      <button
        type="button"
        class="shrink-0 rounded border bg-background px-3 py-1.5 font-medium hover:bg-accent"
        onclick={allowExternalImagesForCurrentDocument}
      >
        {m.viewer.loadExternalImages}
      </button>
    </div>
  {/if}

  <span class="sr-only" role="status" aria-atomic="true" lang={i18n.locale} data-heading-reminder
    >{headingReminder}</span
  >
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={contentEl}
    use:localizeExpandButtons={i18n.locale}
    data-view-scope={paneId}
    aria-busy={isLoading}
    tabindex="-1"
    role="main"
    class="print-expand document-content markdown-body flex-1 overflow-y-auto"
    class:selectable-content={!isLoading && !!activeContent}
    class:spaced-lines={spacedLines}
    class:spaced-letters={spacedLetters}
    style="scrollbar-gutter: stable; font-size: {contentZoom}%"
    style:--reading-width={readingLayout.maxWidth !== DEFAULT_READING_LAYOUT.maxWidth
      ? `${readingLayout.maxWidth}px`
      : null}
    style:--reading-line-height={spacedLines ? readingLayout.lineHeight : null}
    style:--reading-letter-spacing={spacedLetters ? `${readingLayout.letterSpacing}em` : null}
    onclick={handleClick}
    onauxclick={interceptPreviewLink}
    oncontextmenu={handleContextMenu}
    onwheel={handleWheel}
  >
    {#if isLoading}
      <div class="flex h-32 items-center justify-center text-sm text-muted-foreground">
        {m.common.loading}
      </div>
    {:else if isSafeMode && activeContent}
      <SafeModeView
        raw={activeContent.raw}
        headings={activeContent.safeOutline}
        onRequestFull={requestFullRender}
      />
    {:else if isSourceMode && activeContent}
      {#key activeContent.raw}
        <SourceView raw={activeContent.raw} headings={activeContent.safeOutline} />
      {/key}
    {:else if renderError !== null}
      <pre class="whitespace-pre-wrap p-4 text-destructive" role="alert">{renderError}</pre>
    {:else if activeContent}
      {@html renderedHtml}
    {/if}
  </div>
  {#if activeTab?.document && activeTab.source && activeContent && contentEl}
    {#key activeTab.path}
      {#await import("./AnnotationPanel.svelte") then panel}
        <panel.default
          {paneId}
          root={contentEl}
          documentRef={activeTab.document}
          source={activeTab.source}
          title={activeTab.title}
          content={activeContent}
          rendered={!isLoading && !isSafeMode && !isSourceMode && !renderError && !!renderedHtml}
        />
      {/await}
    {/key}
  {/if}
  {#if referenceCopyFeedbackStore.feedback}
    <div
      class="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded border bg-background px-3 py-2 text-sm shadow"
      class:text-destructive={referenceCopyFeedbackStore.feedback.kind === "error"}
      role="status"
      aria-live="polite"
    >
      {referenceCopyFeedbackStore.feedback.message}
    </div>
  {/if}
</div>
