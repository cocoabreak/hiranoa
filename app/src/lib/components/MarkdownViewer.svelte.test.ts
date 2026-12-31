import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { showViewerContextMenu } from "$lib/actions/context-menu";
import { createMarkdownRenderSession } from "$lib/markdown/engine";
import { searchPage } from "$lib/markdown/search-results";
import { lightboxStore } from "$lib/stores/lightbox.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import { readingMessages } from "$lib/i18n/reading";
import { searchStore } from "$lib/stores/search.svelte";
import { sessionUiStateStore } from "$lib/stores/session-ui-state.svelte";
import { contentStore } from "$lib/stores/content.svelte";
import { documentDigest } from "$lib/document-digest";
import { documentKey } from "$lib/document-sources";
import * as images from "$lib/markdown/local-images";
import { readingPositionStore } from "$lib/stores/reading-position.svelte";
import { settingsStore } from "$lib/stores/settings.svelte";
import { DEFAULT_READING_LAYOUT } from "$lib/reading-layout";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { historyStore } from "$lib/stores/history.svelte";
import { documentAnchorStore } from "$lib/stores/document-anchor.svelte";
import { captureOpenTarget, navigateOpenedAnchor, splitView } from "$lib/actions/workspace-actions";
import { navigateHistory } from "$lib/actions/history-actions";
import { scrollToAnchor } from "$lib/markdown/toc-dom";
import { tableView } from "$lib/markdown/table-scroll";
import MarkdownViewer from "./MarkdownViewer.svelte";

vi.mock("$lib/markdown/engine", () => ({ createMarkdownRenderSession: vi.fn() }));
vi.mock("$lib/markdown/toc-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/markdown/toc-dom")>()),
  scrollToAnchor: vi.fn(),
}));
vi.mock("$lib/actions/context-menu", () => ({ showViewerContextMenu: vi.fn() }));
vi.mock("$lib/markdown/search-results", () => ({ searchPage: vi.fn() }));

class Observer {
  observe() {}
  disconnect() {}
}

it.each([
  "wheel",
  "switch",
  "none",
  "switch-before-render",
  "wait-for-render",
  "replace-query-before-render",
])("遅れて完了した全文検索の行選択は新しい手動操作を優先する（%s）", async (action) => {
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("ResizeObserver", Observer);
  const rendering =
    action === "switch-before-render" ||
    action === "wait-for-render" ||
    action === "replace-query-before-render";
  const interrupt = vi.spyOn(readingPositionStore, "interrupt");
  let show!: () => void;
  const ready = new Promise<void>((resolve) => {
    show = resolve;
  });
  vi.mocked(createMarkdownRenderSession).mockReturnValue({
    render: vi.fn(async (raw: string) => {
      if (rendering && raw === "match") await ready;
      return { html: "<p>match</p>", frontmatter: null };
    }),
    cancel: vi.fn(),
  });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(searchPage).mockImplementation(async (root) => {
    if (!root) throw new Error("Expected a rendered document");
    await pending;
    const mark = document.createElement("mark");
    mark.scrollIntoView = vi.fn();
    root.append(mark);
    return {
      marks: [mark],
      lines: [5],
      error: null,
      sourceError: null,
      truncated: false,
      fragmentLimited: false,
      results: { items: [], truncated: false },
    };
  });
  const path = "search.md";
  const paneId = workspaceStore.activePaneId;
  const tabs = tabStore.forPane(paneId);
  const search = searchStore.forPane(paneId);
  tabs.addOrActivate({ id: path, path, title: path });
  contentStore.set(path, { raw: "match", safeOutline: [], safeOutlineTruncated: false });
  try {
    render(MarkdownViewer, { paneId });
    if (rendering) expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
    else await screen.findByText("match");
    const version = search.navVersion;
    search.openSearch();
    search.setRegex(true);
    search.setTargetLine(5);
    search.setQuery("mat.*");
    await tick();
    if (rendering) {
      expect(searchPage).not.toHaveBeenCalled();
      expect(search.targetLine).toBeNull();
    } else await waitFor(() => expect(searchPage).toHaveBeenCalled());
    interrupt.mockClear();
    if (action === "replace-query-before-render") {
      search.setQuery("別の語", false);
      await tick();
    }
    if (action === "wheel") await fireEvent.wheel(screen.getByRole("main"), { deltaY: 100 });
    if (action === "switch" || action === "switch-before-render") {
      contentStore.set("other.md", {
        raw: "other match",
        safeOutline: [],
        safeOutlineTruncated: false,
      });
      tabs.addOrActivate({ id: "other", path: "other.md", title: "other" });
      await waitFor(() => expect(vi.mocked(searchPage).mock.calls.at(-1)?.[1]).toBe("other match"));
      if (action === "switch") expect(vi.mocked(searchPage).mock.calls[0][5].aborted).toBe(true);
    }
    show();
    finish();
    await waitFor(() => expect(search.matchCount).toBe(1));
    expect(search.targetLine).toBeNull();
    const shouldMove = action === "none" || action === "wait-for-render";
    expect(search.navVersion).toBe(version + (shouldMove ? 1 : 0));
    if (!shouldMove) expect(interrupt).not.toHaveBeenCalled();
  } finally {
    interrupt.mockRestore();
    cleanup();
    search.restoreSessionState(null);
    tabs.close("other");
    contentStore.delete("other.md");
    tabs.close(path);
    contentStore.delete(path);
    vi.mocked(searchPage).mockReset();
    vi.unstubAllGlobals();
  }
});

it("描画エラーをマークアップにせずテキストで表示する", async () => {
  const markup = "<strong>Rendering failed</strong>";
  vi.mocked(createMarkdownRenderSession).mockReturnValue({
    render: vi.fn().mockRejectedValue(new Error(markup)),
    cancel: vi.fn(),
  });
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const path = "preview.md";
  const paneId = workspaceStore.activePaneId;
  const tabs = tabStore.forPane(paneId);
  tabs.addOrActivate({ id: path, path, title: path });
  contentStore.set(path, { raw: "# Preview", safeOutline: [], safeOutlineTruncated: false });

  try {
    render(MarkdownViewer, { paneId });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(markup);
    expect(alert.childElementCount).toBe(0);
    await fireEvent.contextMenu(alert);
    expect(showViewerContextMenu).toHaveBeenCalledWith(
      expect.objectContaining({ renderedHtml: null })
    );
  } finally {
    cleanup();
    tabs.close(path);
    contentStore.delete(path);
    consoleError.mockRestore();
  }
});

describe("描画待ちの移動要求", () => {
  const first = {
    id: "first",
    path: "a.md",
    title: "a.md",
    document: { sourceId: "test", path: "a.md" },
  };
  const second = { id: "second", path: "b.md", title: "b.md" };
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", Observer);
    vi.stubGlobal("ResizeObserver", Observer);
    workspaceStore.reset();
    for (const t of [first, second]) {
      contentStore.set(t.path, { raw: t.id, safeOutline: [], safeOutlineTruncated: false });
    }
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    workspaceStore.reset();
    sessionUiStateStore.clear();
    for (const t of [first, second]) contentStore.delete(t.path);
    vi.mocked(searchPage).mockReset();
    vi.mocked(scrollToAnchor).mockReset();
    vi.unstubAllGlobals();
  });

  it("行番号を切り替えても段落、コード、検索の目印と読書位置を保つ", async () => {
    const html =
      '<p>昼</p><pre class="shiki dark-plus" data-source-line="4"><code><span class="line">word</span></code></pre>';
    const draw = vi.fn(async () => ({ html, frontmatter: null }));
    vi.mocked(createMarkdownRenderSession).mockReturnValue({ render: draw, cancel: vi.fn() });
    tabStore.addOrActivate(first);
    const initial = settingsStore.settings.showLineNumbers;
    try {
      render(MarkdownViewer);
      const paragraph = await screen.findByText("昼");
      const root = screen.getByRole("main");
      const code = root.querySelector("pre")!;
      const mark = document.createElement("mark");
      paragraph.append(mark);
      root.scrollTop = 604;
      const view = readingPositionStore.active(workspaceStore.activePaneId);
      expect(view).toBeDefined();
      for (const enabled of [!initial, initial]) {
        settingsStore.toggleLineNumbers();
        await tick();
        expect(draw).toHaveBeenCalledOnce();
        expect(root).toContainElement(mark);
        expect(root.querySelector("pre")).toBe(code);
        expect(code.classList.contains("line-numbers")).toBe(enabled);
        expect(code.textContent).toBe("word");
        expect(root.scrollTop).toBe(604);
        expect(readingPositionStore.active(workspaceStore.activePaneId)).toBe(view);
      }
    } finally {
      if (initial !== settingsStore.settings.showLineNumbers) settingsStore.toggleLineNumbers();
    }
  });

  it("描画中に変えた行番号を、描画のやり直しなしで反映する", async () => {
    const gate = Promise.withResolvers<void>();
    const draw = vi.fn(async () => {
      await gate.promise;
      return {
        html: '<pre class="shiki dark-plus" data-source-line="2"><code>word</code></pre>',
        frontmatter: null,
      };
    });
    vi.mocked(createMarkdownRenderSession).mockReturnValue({ render: draw, cancel: vi.fn() });
    tabStore.addOrActivate(first);
    render(MarkdownViewer);
    expect(draw).toHaveBeenCalledOnce();
    settingsStore.toggleLineNumbers();
    try {
      gate.resolve();
      const code = (await screen.findByText("word")).closest("pre")!;
      expect(draw).toHaveBeenCalledOnce();
      expect(code.classList.contains("line-numbers")).toBe(settingsStore.settings.showLineNumbers);
    } finally {
      settingsStore.toggleLineNumbers();
    }
  });

  it("後から届くセッションの位置で同じ DOM のローカル画像取得を中止しない", async () => {
    const cancel = vi.fn();
    const load = vi
      .spyOn(images, "hydrateLocalImages")
      .mockReturnValue({ done: new Promise(() => {}), cancel });
    vi.mocked(createMarkdownRenderSession).mockReturnValue({
      render: vi.fn(async () => ({
        html: '<p><img src="img.png" alt="表紙"></p>',
        frontmatter: null,
      })),
      cancel: vi.fn(),
    });
    tabStore.addOrActivate({
      ...first,
      source: {
        id: "test",
        kind: "native",
        label: "notes",
        nativePath: "D:/notes",
        capabilities: {
          watch: "entries",
          externalEditor: true,
          respectGitignore: true,
          fullTextSearch: true,
          wikiLinks: true,
        },
      },
    });
    try {
      render(MarkdownViewer);
      const image = await screen.findByAltText("表紙");
      const view = readingPositionStore.active(workspaceStore.activePaneId);
      expect(view).toBeDefined();
      sessionUiStateStore.restoreScrollPositions(first.id, { rendered: 540 });
      await tick();
      expect(readingPositionStore.active(workspaceStore.activePaneId)).not.toBe(view);
      expect(screen.getByAltText("表紙")).toBe(image);
      expect(load).toHaveBeenCalledOnce();
      expect(cancel).not.toHaveBeenCalled();
      cleanup();
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      load.mockRestore();
    }
  });

  it.each(["same", "wheel", "anchor", "pane", "view", "replaced"])(
    "同じ文書への相対リンクの解決中に入った操作を優先する（%s）",
    async (action) => {
      const gate = Promise.withResolvers<typeof first.document>();
      const invoke = vi.fn((cmd: string) =>
        cmd === "resolve_source_document_link" ? gate.promise : Promise.resolve(null)
      );
      vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
      vi.mocked(createMarkdownRenderSession).mockReturnValue({
        render: vi.fn(async () => ({
          html: '<a href="./a.md#old">相対</a><a href="#new">直接</a>',
          frontmatter: null,
        })),
        cancel: vi.fn(),
      });
      const path = documentKey(first.document);
      const pane = workspaceStore.activePaneId;
      contentStore.set(path, { raw: "first", safeOutline: [], safeOutlineTruncated: false });
      tabStore.addOrActivate({
        ...first,
        path,
        source: {
          id: "test",
          kind: "native",
          label: "notes",
          nativePath: "D:/notes",
          capabilities: {
            watch: "entries",
            externalEditor: true,
            respectGitignore: true,
            fullTextSearch: true,
            wikiLinks: true,
          },
        },
      });
      try {
        render(MarkdownViewer);
        const link = await screen.findByText("相対");
        await fireEvent.click(link);
        expect(invoke).toHaveBeenCalledWith(
          "resolve_source_document_link",
          expect.anything(),
          undefined
        );
        if (action === "wheel") await fireEvent.wheel(link);
        if (action === "anchor") await fireEvent.click(screen.getByText("直接"));
        if (action === "replaced") captureOpenTarget();
        if (action === "view")
          sessionUiStateStore.restoreScrollPositions(first.id, { rendered: 540 });
        if (action === "pane") {
          workspaceStore.activate(workspaceStore.addPane()!);
          workspaceStore.activate(pane);
        }
        await tick();
        gate.resolve(first.document);
        await gate.promise;
        await tick();
        const destinations = vi.mocked(scrollToAnchor).mock.calls.map((call) => call[1]);
        expect(destinations).toEqual(
          action === "same" ? ["old"] : action === "anchor" ? ["new"] : []
        );
      } finally {
        cleanup();
        contentStore.delete(path);
      }
    }
  );

  it.each(["same", "switch", "mode", "replaced"])(
    "リンク先の描画完了まで、元の移動指示だけを有効にする（%s）",
    async (action) => {
      const gate = Promise.withResolvers<void>();
      vi.mocked(createMarkdownRenderSession).mockReturnValue({
        render: vi.fn(async (raw: string) => {
          if (raw === "first") await gate.promise;
          return { html: "<h2>" + raw + "</h2>", frontmatter: null };
        }),
        cancel: vi.fn(),
      });
      tabStore.addOrActivate(first);
      render(MarkdownViewer);
      const target = captureOpenTarget();
      navigateOpenedAnchor(target, "first");
      await tick();
      expect(documentAnchorStore.pending?.anchor).toBe("first");
      if (action === "switch") tabStore.addOrActivate(second);
      if (action === "mode") tabStore.updateTab(first.id, { viewMode: "source" });
      if (action === "replaced") captureOpenTarget();
      await tick();
      gate.resolve();
      if (action === "switch") {
        await screen.findByText("second");
        tabStore.setActive(first.id);
      }
      if (action === "mode") tabStore.updateTab(first.id, { viewMode: "rendered" });
      await screen.findByText("first");
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      expect(documentAnchorStore.pending).toBeUndefined();
      expect(scrollToAnchor).toHaveBeenCalledTimes(action === "same" ? 1 : 0);
    }
  );

  it("文書の初回描画中に確定した検索を、描画後の本文と一覧がそろってから通知する", async ({
    onTestFinished,
  }) => {
    // jsdom では検索結果ボタンのスクロールを実行できない。
    const prototype = HTMLButtonElement.prototype;
    if (!("scrollIntoView" in prototype)) {
      Object.defineProperty(prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
      onTestFinished(() => {
        Reflect.deleteProperty(prototype, "scrollIntoView");
      });
    }
    const gate = Promise.withResolvers<void>();
    vi.mocked(createMarkdownRenderSession).mockReturnValue({
      render: vi.fn(async () => {
        await gate.promise;
        return { html: "<p>朝</p>", frontmatter: null };
      }),
      cancel: vi.fn(),
    });
    vi.mocked(searchPage).mockImplementation(async (root) => {
      if (!root) throw new Error("Expected a rendered document");
      const mark = document.createElement("mark");
      mark.scrollIntoView = vi.fn();
      root.append(mark);
      return {
        marks: [mark],
        lines: [1],
        error: null,
        sourceError: null,
        truncated: false,
        fragmentLimited: false,
        results: {
          items: [{ line: 1, match: "朝", before: "", after: "", markIndex: 0 }],
          truncated: false,
        },
      };
    });
    tabStore.addOrActivate(first);
    render(MarkdownViewer);
    searchStore.openSearch();
    const input = await screen.findByRole("textbox");
    await fireEvent.input(input, { target: { value: "朝" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(searchPage).not.toHaveBeenCalled();
    gate.resolve();
    const position = readingMessages[i18n.locale].search.position(1, 1, false);
    const status = within(screen.getByRole("search")).getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent(position));
    expect(input).toHaveFocus();
  });

  it("描画エラーは本文の一致に数えず、原文だけを引き続き検索できる", async () => {
    const gate = Promise.withResolvers<void>();
    vi.mocked(createMarkdownRenderSession).mockReturnValue({
      render: vi.fn(async () => {
        await gate.promise;
        throw new Error("render-failed");
      }),
      cancel: vi.fn(),
    });
    const actual = await vi.importActual<typeof import("$lib/markdown/search-results")>(
      "$lib/markdown/search-results"
    );
    vi.mocked(searchPage).mockImplementation(actual.searchPage);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      tabStore.addOrActivate(first);
      render(MarkdownViewer);
      searchStore.openSearch();
      const input = await screen.findByRole("textbox");
      const find = async (value: string) => {
        await fireEvent.input(input, { target: { value } });
        await fireEvent.keyDown(input, { key: "Enter" });
      };
      await find("render-failed");
      gate.resolve();
      const alert = await screen.findByRole("alert");
      const m = readingMessages[i18n.locale].search;
      const status = within(screen.getByRole("search")).getByRole("status");
      await waitFor(() => expect(status).toHaveTextContent(m.partialError(true, "failure")));
      expect(status).not.toHaveTextContent(m.none);
      expect(alert).toHaveTextContent("render-failed");
      expect(alert.querySelector("mark")).toBeNull();
      expect(searchStore.matchCount).toBe(0);
      await find("first");
      await waitFor(() => expect(status).toHaveTextContent(m.inSource(1, false)));
      expect(searchStore.results[0]).toMatchObject({ line: 1, match: "first" });
    } finally {
      error.mockRestore();
    }
  });

  it("別の文書の描画完了を待たずに前の画像の拡大表示を閉じる", async () => {
    const gate = Promise.withResolvers<void>();
    vi.mocked(createMarkdownRenderSession).mockReturnValue({
      render: vi.fn(async (raw: string) => {
        if (raw === "second") await gate.promise;
        return {
          html:
            raw === "first"
              ? '<div class="markdown-body"><img alt="表紙"></div>'
              : "<h2>次の文書</h2>",
          frontmatter: null,
        };
      }),
      cancel: vi.fn(),
    });
    tabStore.addOrActivate(first);
    const { container } = render(MarkdownViewer);
    const trigger = await waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>(".lightbox-trigger-button");
      expect(button).not.toBeNull();
      return button!;
    });
    await fireEvent.click(trigger);
    expect(lightboxStore.open).toBe(true);
    tabStore.addOrActivate(second);
    await tick();
    expect(trigger.isConnected).toBe(false);
    expect(lightboxStore.open).toBe(false);
    gate.resolve();
    await screen.findByText("次の文書");
  });

  async function searchView(
    wait?: Promise<void>,
    initial?: Promise<void>,
    redraw?: Promise<void>,
    html = "<p>word word</p>"
  ) {
    // Web Crypto の完了は偽タイマーで進められない。
    await documentDigest(contentStore.get(first.path)!);
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    let rendered = false;
    vi.mocked(createMarkdownRenderSession).mockReturnValue({
      render: vi.fn(async () => {
        await (rendered ? redraw : initial);
        rendered = true;
        return { html, frontmatter: null };
      }),
      cancel: vi.fn(),
    });
    const scrolled = vi.fn();
    vi.mocked(searchPage).mockImplementation(async (root, _raw, query, _regex, _source, signal) => {
      if (query === "word") await wait;
      const marks = [320, 640].map((top) => {
        const mark = document.createElement("mark");
        if (root && !signal.aborted) root.append(mark);
        mark.scrollIntoView = () => {
          scrolled(top);
          root!.scrollTop = top;
          root!.dispatchEvent(new Event("scroll"));
          root!.dispatchEvent(new Event("scrollend"));
        };
        return mark;
      });
      return {
        marks,
        lines: [1, 15],
        error: null,
        sourceError: null,
        truncated: false,
        fragmentLimited: false,
        results: { items: [], truncated: false },
      };
    });
    tabStore.addOrActivate(first);
    historyStore.record(first);
    sessionUiStateStore.restoreScrollPositions(first.id, { rendered: 110 });
    render(MarkdownViewer);
    const root = screen.getByRole("main");
    Object.defineProperties(root, {
      clientWidth: { value: 450, configurable: true },
      clientHeight: { value: 210 },
      scrollHeight: { value: 1300 },
    });
    await vi.advanceTimersByTimeAsync(80);
    return { root, scrolled };
  }

  it("本文の組み方・倍率だけを CSS 更新前に補正し、DOM と履歴を保つ", async () => {
    const { root } = await searchView();
    const paragraph = root.querySelector("p");
    const view = readingPositionStore.active(workspaceStore.activePaneId)!;
    const reflow = view.reflow;
    const before: string[][] = [];
    const spy = vi.spyOn(view, "reflow").mockImplementation((change) => {
      before.push([root.style.getPropertyValue("--reading-width"), root.style.fontSize]);
      reflow(change);
    });
    try {
      settingsStore.setReadingLayout({ lineHeight: 2.1, letterSpacing: 0.06, maxWidth: 640 });
      await tick();
      expect(before).toEqual([["", "100%"]]);
      expect(root).toHaveClass("spaced-lines", "spaced-letters");
      expect(root.style.getPropertyValue("--reading-line-height")).toBe("2.1");
      expect(root.style.getPropertyValue("--reading-letter-spacing")).toBe("0.06em");
      expect(root.style.getPropertyValue("--reading-width")).toBe("640px");
      settingsStore.setContentZoom(120);
      await vi.advanceTimersByTimeAsync(90);
      expect(before[1]).toEqual(["640px", "100%"]);
      expect(root.style.fontSize).toBe("120%");
      settingsStore.setContentZoom(120);
      await tick();
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls).toEqual([["layout"], ["zoom"]]);
      expect(root.style.getPropertyValue("--reading-width")).toBe("640px");
      expect(root.querySelector("p")).toBe(paragraph);
      expect(historyStore.entries).toHaveLength(1);
      settingsStore.setReadingLayout(DEFAULT_READING_LAYOUT);
      await tick();
      expect(before[2]).toEqual(["640px", "120%"]);
      expect(root).not.toHaveClass("spaced-lines");
      expect(root).not.toHaveClass("spaced-letters");
      expect(root.style.getPropertyValue("--reading-width")).toBe("");
    } finally {
      spy.mockRestore();
      settingsStore.setReadingLayout(DEFAULT_READING_LAYOUT);
      settingsStore.resetZoom();
    }
  });

  it.each(["source", "safe"])("%s 表示には本文の設定を適用しない", async (mode) => {
    const { root } = await searchView();
    try {
      tabStore.updateTab(
        first.id,
        mode === "safe" ? { renderMode: "safe" } : { viewMode: "source" }
      );
      await tick();
      const view = readingPositionStore.active(workspaceStore.activePaneId)!;
      expect(view.mode).toBe(mode);
      const restore = vi.spyOn(view, "restore");
      settingsStore.setReadingLayout({ lineHeight: 1.9, letterSpacing: 0.12, maxWidth: 960 });
      await tick();
      expect(restore).not.toHaveBeenCalled();
      expect(root).not.toHaveClass("spaced-lines");
      expect(root).not.toHaveClass("spaced-letters");
      expect(root.style.getPropertyValue("--reading-width")).toBe("");
    } finally {
      settingsStore.setReadingLayout(DEFAULT_READING_LAYOUT);
    }
  });

  it.each(["走査中", "移動待ち"])(
    "表の標準の左右キーで検索の予約だけを取り消す（%s）",
    async (stage) => {
      const scan = Promise.withResolvers<void>();
      const { root, scrolled } = await searchView(
        scan.promise,
        undefined,
        undefined,
        "<table><tr><td>word</td><td>word</td></tr></table>"
      );
      const table = tableView(root.querySelector("table")!)!;
      Object.defineProperties(table.viewport, {
        clientWidth: { value: 150 },
        scrollWidth: { value: 600 },
      });
      table.measure();
      searchStore.openSearch();
      searchStore.setQuery("word");
      await tick();
      expect(searchStore.searching).toBe(true);
      if (stage === "移動待ち") {
        scan.resolve();
        await vi.advanceTimersByTimeAsync(20);
        expect(searchStore.matchCount).toBe(2);
      }
      table.viewport.focus();
      const arrow = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      table.viewport.dispatchEvent(arrow);
      expect(arrow.defaultPrevented).toBe(false);
      table.viewport.scrollLeft = 40;
      scan.resolve();
      await vi.advanceTimersByTimeAsync(300);
      expect(scrolled).not.toHaveBeenCalled();
      expect(historyStore.search).toBeDefined();
      expect(table.viewport.scrollLeft).toBe(40);
      expect(searchStore.matchCount).toBe(2);
    }
  );

  it("初回描画中の検索では復元後の行を使い、一覧・次候補を重複して扱わない", async () => {
    const initial = Promise.withResolvers<void>();
    const { root, scrolled } = await searchView(undefined, initial.promise);
    searchStore.openSearch();
    searchStore.setQuery("word");
    await tick();
    expect(historyStore.search).toBeUndefined();
    initial.resolve();
    await vi.advanceTimersByTimeAsync(200);
    expect(historyStore.search?.origin.position.top).toBe(110);
    expect(root.scrollTop).toBe(320);
    searchStore.selectResult(1, 15);
    await vi.advanceTimersByTimeAsync(120);
    expect(root.scrollTop).toBe(640);
    searchStore.next();
    await vi.advanceTimersByTimeAsync(120);
    expect(scrolled.mock.calls).toEqual([[320], [640], [320]]);
    searchStore.closeSearch();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([110, 320]);
    expect(document.querySelector(".find-panel")).toBeNull();
  });

  it.each(["閉じる", "ホイール", "ペインを往復", "文書更新", "別タブ", "次の語", "破棄"])(
    "遅れた文書内検索の完了より後の操作を優先する（%s）",
    async (action) => {
      const gate = Promise.withResolvers<void>();
      const { root, scrolled } = await searchView(gate.promise);
      const pane = workspaceStore.activePaneId;
      searchStore.openSearch();
      searchStore.setQuery("word");
      await tick();
      expect(searchStore.searching).toBe(true);
      if (action === "閉じる") searchStore.closeSearch();
      if (action === "ホイール") root.dispatchEvent(new WheelEvent("wheel"));
      if (action === "ペインを往復") {
        workspaceStore.activate(workspaceStore.addPane()!);
        workspaceStore.activate(pane);
      }
      if (action === "文書更新")
        contentStore.set(first.path, {
          raw: "changed",
          safeOutline: [],
          safeOutlineTruncated: false,
        });
      if (action === "別タブ") tabStore.addOrActivate(second);
      if (action === "次の語") searchStore.setQuery("next");
      if (action === "破棄") {
        workspaceStore.addPane();
        workspaceStore.removePane(pane);
        cleanup();
      }
      await vi.advanceTimersByTimeAsync(80);
      gate.resolve();
      await vi.advanceTimersByTimeAsync(240);
      expect(scrolled).toHaveBeenCalledTimes(action === "次の語" ? 1 : 0);
      expect(historyStore.entries.length).toBeLessThanOrEqual(1);
      if (action === "閉じる" || action === "破棄") {
        expect(vi.mocked(searchPage).mock.calls[0][5].aborted).toBe(true);
        expect(historyStore.search).toBeUndefined();
        expect(document.querySelector(".find-panel [role=status]")).toBeNull();
      }
    }
  );

  it.each([70, 170, 230])(
    "入力から %i ms 後のホイール操作で古い移動と通知を取り消す",
    async (delay) => {
      const gate = Promise.withResolvers<void>();
      const { root, scrolled } = await searchView(gate.promise);
      searchStore.openSearch();
      await tick();
      const input = screen.getByRole("textbox");
      await fireEvent.input(input, { target: { value: "word" } });
      if (delay === 230) gate.resolve();
      await vi.advanceTimersByTimeAsync(delay);
      root.dispatchEvent(new WheelEvent("wheel"));
      root.scrollTop = 198;
      gate.resolve();
      await vi.advanceTimersByTimeAsync(390);
      expect(input).toHaveFocus();
      expect(searchStore.query).toBe("word");
      expect(searchStore.matchCount).toBe(2);
      expect(root.scrollTop).toBe(198);
      expect(scrolled).toHaveBeenCalledTimes(delay === 230 ? 1 : 0);
      expect(document.querySelector(".find-panel [role=status]")?.textContent).toBe("");
      searchStore.closeSearch();
      expect(historyStore.entries).toHaveLength(delay === 230 ? 2 : 1);
    }
  );

  it.each(["切り替え", "モード変更", "分割", "移動中の閉鎖"])(
    "同じ版の再描画で本文がない間も実移動を確定する（%s）",
    async (action) => {
      const gate = Promise.withResolvers<void>();
      const { root } = await searchView(undefined, undefined, gate.promise);
      const pane = workspaceStore.activePaneId;
      const history = historyStore.forPane(pane);
      searchStore.openSearch();
      searchStore.setQuery("word");
      await vi.advanceTimersByTimeAsync(130);
      const view = readingPositionStore.active(pane)!;
      const interrupted = action === "移動中の閉鎖";
      if (interrupted) {
        const mark = document.createElement("mark");
        mark.scrollIntoView = vi.fn();
        root.append(mark);
        view.scrollToMatch(mark);
        root.scrollTop = 484;
        root.dispatchEvent(new Event("scroll"));
      }
      // 内容と版を保ったまま図の配置設定で再描画し、旧ビューが外れた状態を作る。
      tabStore.updateTab(first.id, { mermaidLayout: "dagre" });
      await tick();
      expect(root).toHaveAttribute("aria-busy", "true");
      expect(readingPositionStore.active(pane)).toBeUndefined();
      if (action === "切り替え") {
        tabStore.addOrActivate(second);
        history.record(second);
      } else if (action === "モード変更") tabStore.updateTab(first.id, { viewMode: "source" });
      else if (action === "分割") splitView();
      else searchStore.closeSearch();
      expect(history.search).toBeUndefined();
      expect(history.entries.slice(0, 2).map((e) => e.positions.rendered?.position.top)).toEqual([
        110,
        interrupted ? 484 : 320,
      ]);
      if (action === "分割")
        expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([
          110, 320,
        ]);
      gate.resolve();
      await vi.advanceTimersByTimeAsync(160);
      expect(history.entries).toHaveLength(action === "切り替え" ? 3 : 2);
    }
  );

  it("前回と同じ語を開いた直後に上書きしても検索移動は一度だけ行う", async () => {
    const { scrolled } = await searchView();
    searchStore.setQuery("word");
    searchStore.openSearch();
    await vi.advanceTimersByTimeAsync(10);
    await fireEvent.input(screen.getByRole("textbox"), { target: { value: "word" } });
    await vi.advanceTimersByTimeAsync(300);
    expect(scrolled).toHaveBeenCalledOnce();
    searchStore.closeSearch();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([110, 320]);
  });

  it.each(["非表示", "描画待ち"])("%s のペインも文書更新前の版で検索を確定する", async (status) => {
    const gate = Promise.withResolvers<void>();
    const { root } = await searchView(undefined, undefined, gate.promise);
    const pane = workspaceStore.activePaneId;
    const history = historyStore.forPane(pane);
    const revision = contentStore.revision(first.path);
    searchStore.openSearch();
    searchStore.setQuery("word");
    await vi.advanceTimersByTimeAsync(150);
    if (status === "非表示") {
      workspaceStore.activate(workspaceStore.addPane()!);
      Object.defineProperty(root, "clientWidth", { value: 0 });
    } else {
      tabStore.updateTab(first.id, { mermaidLayout: "dagre" });
      await tick();
      expect(readingPositionStore.active(pane)).toBeUndefined();
    }
    contentStore.set(second.path, {
      raw: "other updated",
      safeOutline: [],
      safeOutlineTruncated: false,
    });
    expect(history.search?.moved).toBe(true);
    contentStore.set(first.path, {
      raw: "first updated",
      safeOutline: [],
      safeOutlineTruncated: false,
    });
    expect(history.search).toBeUndefined();
    expect(history.entries.map((e) => e.positions.rendered?.position.top)).toEqual([110, 320]);
    expect(history.current.positions.rendered?.revision).toBe(revision);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(150);
    expect(history.entries).toHaveLength(2);
  });

  it("新しい入力の確定待ちや変換中に、以前の語の予約を実行しない", async () => {
    const { scrolled } = await searchView();
    searchStore.openSearch();
    searchStore.setQuery("word");
    await vi.advanceTimersByTimeAsync(20);
    const input = screen.getByRole("textbox");
    await fireEvent.input(input, { target: { value: "n" } });
    await vi.advanceTimersByTimeAsync(80);
    expect(scrolled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(80);
    await fireEvent.compositionStart(input);
    await vi.advanceTimersByTimeAsync(210);
    expect(scrolled).not.toHaveBeenCalled();
    await fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(searchStore.open).toBe(true);
    searchStore.closeSearch();
    expect(historyStore.entries).toHaveLength(1);
  });

  it("取り消された全文検索の行指定を通常の検索移動として扱わない", async () => {
    const { scrolled } = await searchView();
    searchStore.openSearch("global");
    searchStore.setTargetLine(15, () => false);
    searchStore.setQuery("word");
    await vi.advanceTimersByTimeAsync(140);
    expect(scrolled).not.toHaveBeenCalled();
    expect(historyStore.search).toBeUndefined();
  });

  it("全文検索の行指定と復元時の再走査を除外し、明示的な次候補から履歴を始める", async () => {
    const { scrolled } = await searchView();
    searchStore.restoreSessionState({ open: true, query: "word", useRegex: false });
    await vi.advanceTimersByTimeAsync(100);
    expect(scrolled).not.toHaveBeenCalled();
    searchStore.openSearch("global");
    searchStore.setTargetLine(15);
    searchStore.setQuery("word");
    await vi.advanceTimersByTimeAsync(100);
    expect(scrolled.mock.calls).toEqual([[640]]);
    expect(historyStore.search).toBeUndefined();
    searchStore.next();
    await vi.advanceTimersByTimeAsync(100);
    searchStore.closeSearch();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([640, 320]);
  });

  it("移動済みの版を差し替える直前で検索を区切り、同じ語の再走査で移動しない", async () => {
    const { scrolled } = await searchView();
    searchStore.openSearch();
    searchStore.setQuery("word");
    await vi.advanceTimersByTimeAsync(100);
    const previous = contentStore.revision(first.path);
    contentStore.set(first.path, { raw: "updated", safeOutline: [], safeOutlineTruncated: false });
    expect(historyStore.search).toBeUndefined();
    expect(historyStore.entries.map((e) => e.positions.rendered?.position.top)).toEqual([110, 320]);
    expect(historyStore.current.positions.rendered?.revision).toBe(previous);
    await vi.advanceTimersByTimeAsync(180);
    expect(scrolled).toHaveBeenCalledOnce();
    expect(historyStore.peek(-1, [first])).toBeUndefined();
  });

  it("同じ検索語の別の行をソース表示で選択し、次のタブに行指定を持ち越さない", async () => {
    vi.mocked(createMarkdownRenderSession).mockReturnValue({ render: vi.fn(), cancel: vi.fn() });
    vi.mocked(searchPage).mockImplementation(async (root) => {
      if (!root) throw new Error("Expected a rendered document");
      const marks = [1, 15].map(() => {
        const mark = document.createElement("mark");
        mark.scrollIntoView = vi.fn();
        root.append(mark);
        return mark;
      });
      return {
        marks,
        lines: [1, 15],
        error: null,
        sourceError: null,
        truncated: false,
        fragmentLimited: false,
        results: { items: [], truncated: false },
      };
    });
    tabStore.addOrActivate({ ...first, viewMode: "source" });
    render(MarkdownViewer);
    const select = (line: number) => {
      searchStore.openSearch("global");
      searchStore.setTargetLine(line, captureOpenTarget().valid);
      searchStore.setQuery("match");
    };
    const old = searchStore.navVersion;
    select(1);
    await waitFor(() => expect(searchStore.navVersion).toBe(old + 1));
    expect(searchStore.currentIndex).toBe(0);
    select(15);
    await waitFor(() => expect(searchStore.navVersion).toBe(old + 2));
    expect(searchStore.currentIndex).toBe(1);
    expect(searchStore.targetLine).toBeNull();
    tabStore.addOrActivate({ ...second, viewMode: "source" });
    await waitFor(() => expect(searchStore.currentIndex).toBe(0));
    expect(searchStore.navVersion).toBe(old + 2);
    expect(searchStore.targetLine).toBeNull();
  });

  it("履歴移動先の描画が失敗しても起点を保ち、同方向の再操作で再描画する", async () => {
    let attempts = 0;
    vi.mocked(createMarkdownRenderSession).mockReturnValue({
      render: vi.fn(async (raw: string) => {
        if (raw === "first" && ++attempts === 1) throw new Error("render failed");
        return { html: "<p>" + raw + "</p>", frontmatter: null };
      }),
      cancel: vi.fn(),
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const tab of [first, second]) {
        tabStore.addOrActivate(tab);
        historyStore.record(tab);
      }
      render(MarkdownViewer);
      const root = screen.getByRole("main");
      Object.defineProperties(root, {
        clientWidth: { value: 500 },
        clientHeight: { value: 350 },
        scrollHeight: { value: 1200 },
      });
      await screen.findByText("second");
      await navigateHistory(-1);
      await screen.findByRole("alert");
      expect(historyStore.request?.retry).toBe(true);
      expect(historyStore.current.path).toBe("b.md");
      await navigateHistory(-1);
      await screen.findByText("first");
      await waitFor(() => expect(historyStore.current.path).toBe("a.md"));
      expect(historyStore.request).toBeUndefined();
      expect(historyStore.entries).toHaveLength(2);
      expect(attempts).toBe(2);
      expect(root).toHaveFocus();
    } finally {
      log.mockRestore();
    }
  });
});
