import { fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet, tick } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import { focusReadingTarget } from "$lib/actions/focus-trap";
import { panels } from "$lib/actions/panels.svelte";
import { annotationViews } from "$lib/stores/annotation-views";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import TocPanel from "./TocPanel.svelte";

afterEach(() => {
  workspaceStore.root()?.remove();
  annotationViews.clear();
  workspaceStore.reset();
  panels.layout(false, false);
  panels.selectToc("toc");
});

async function openNotes() {
  const pane = workspaceStore.activePaneId;
  const root = document.createElement("main");
  root.tabIndex = -1;
  const previous = document.createElement("p");
  root.append(previous);
  document.body.append(root);
  workspaceStore.setRoot(pane, root);
  focusReadingTarget(previous, new AbortController().signal);
  annotationViews.set(pane, {
    count: 1,
    hasMatch: false,
    editing: false,
    list: createRawSnippet<[() => void]>((onNavigate) => ({
      render: () => "<button>朝の引用</button>",
      setup(button) {
        button.addEventListener("click", onNavigate());
      },
    })),
  });
  panels.layout(true, true);
  panels.selectToc("notes");
  render(TocPanel, { compact: true });
  await tick();
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  return { root, previous };
}

it("注釈を選ぶと前の段落へ戻さず、スクロールさせずに本文領域へ渡す", async () => {
  const { root, previous } = await openNotes();
  const restore = vi.spyOn(previous, "focus");
  const focus = vi.spyOn(root, "focus");
  await fireEvent.click(screen.getByText("朝の引用"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(restore).not.toHaveBeenCalled();
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(root).toHaveFocus();
});

it("注釈を選ばずに Escape で閉じると元の段落へ戻る", async () => {
  const { previous } = await openNotes();
  await fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(previous).toHaveFocus();
});
