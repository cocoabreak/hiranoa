import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { showViewerContextMenu } from "$lib/actions/context-menu";
import { createMarkdownRenderSession } from "$lib/markdown/engine";
import { searchPage } from "$lib/markdown/search-results";
import { searchStore } from "$lib/stores/search.svelte";
import { contentStore } from "$lib/stores/content.svelte";
import { readingPositionStore } from "$lib/stores/reading-position.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { historyStore } from "$lib/stores/history.svelte";
import { documentAnchorStore } from "$lib/stores/document-anchor.svelte";
import { captureOpenTarget, navigateOpenedAnchor } from "$lib/actions/workspace-actions";
import { navigateHistory } from "$lib/actions/history-actions";
import { scrollToAnchor } from "$lib/markdown/toc-dom";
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

it.each(["wheel", "switch", "none", "switch-before-render", "wait-for-render"])(
  "遅れて完了した全文検索の行選択は新しい手動操作を優先する（%s）",
  async (action) => {
    vi.stubGlobal("IntersectionObserver", Observer);
    vi.stubGlobal("ResizeObserver", Observer);
    const rendering = action === "switch-before-render" || action === "wait-for-render";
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
      await pending;
      const mark = document.createElement("mark");
      mark.scrollIntoView = vi.fn();
      root.append(mark);
      return {
        marks: [mark],
        lines: [5],
        error: null,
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
      if (action === "wheel") await fireEvent.wheel(screen.getByRole("main"), { deltaY: 100 });
      if (action === "switch" || action === "switch-before-render") {
        contentStore.set("other.md", {
          raw: "other match",
          safeOutline: [],
          safeOutlineTruncated: false,
        });
        tabs.addOrActivate({ id: "other", path: "other.md", title: "other" });
        await waitFor(() =>
          expect(vi.mocked(searchPage).mock.calls.at(-1)?.[1]).toBe("other match")
        );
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
  }
);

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
    workspaceStore.reset();
    for (const t of [first, second]) contentStore.delete(t.path);
    vi.mocked(searchPage).mockReset();
    vi.mocked(scrollToAnchor).mockReset();
    vi.unstubAllGlobals();
  });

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

  it("同じ検索語の別の行をソース表示で選択し、次のタブに行指定を持ち越さない", async () => {
    vi.mocked(createMarkdownRenderSession).mockReturnValue({ render: vi.fn(), cancel: vi.fn() });
    vi.mocked(searchPage).mockImplementation(async (root) => {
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
        truncated: false,
        fragmentLimited: false,
        results: { items: [], truncated: false },
      };
    });
    tabStore.addOrActivate({ ...first, viewMode: "source" });
    render(MarkdownViewer);
    const select = (line: number) => {
      searchStore.openSearch();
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
