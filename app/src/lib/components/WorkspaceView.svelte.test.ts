import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as files from "$lib/actions/file-actions";
import * as security from "$lib/actions/security";
import { splitView, unsplitView } from "$lib/actions/workspace-actions";
import { i18n } from "$lib/i18n/index.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { restoreSessionSnapshot } from "$lib/tabs-store";
import WorkspaceView from "./WorkspaceView.svelte";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

beforeEach(() => {
  i18n.setLocale("ja");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  workspaceStore.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectActive(active: HTMLElement, other: HTMLElement, text: string) {
  const label = within(active).getByText(text);
  expect(label.tabIndex).toBe(-1);
  expect(label.id).not.toBe(within(other).getByText(text).id);
  expect(active).toHaveAttribute("aria-describedby", label.id);
  expect(active).toHaveAccessibleDescription(text);
  expect(active).toHaveClass("pane-active");
  expect(other).not.toHaveAttribute("aria-describedby");
  expect(other).not.toHaveClass("pane-active");
}

describe("WorkspaceView", () => {
  it("同じ文書の選択タブを左右に残し、操作側だけに日英の説明を付ける", async () => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    render(WorkspaceView, { ready: true });
    const left = screen.getByRole("region", { name: "左ペイン" });
    expect(screen.queryByText("操作中")).toBeNull();
    expect(left).not.toHaveAttribute("aria-describedby");

    splitView();
    await tick();
    const right = screen.getByRole("region", { name: "右ペイン" });
    expectActive(right, left, "操作中");
    const tabs = screen.getAllByRole("button", { current: "page" });
    expect(tabs).toHaveLength(2);
    await fireEvent.pointerDown(within(left).getByRole("main"));
    expectActive(left, right, "操作中");
    tabs[1].focus();
    await tick();
    expectActive(right, left, "操作中");
    i18n.setLocale("en");
    await tick();
    expect(left).toHaveAccessibleName("Left pane");
    expect(right).toHaveAccessibleName("Right pane");
    expectActive(right, left, "Active");
    expect(screen.getAllByRole("button", { current: "page" })).toEqual(tabs);
    expect(tabs[1]).toHaveFocus();
  });

  it.each(["解除", "最後のタブを閉じる"])("%sで操作側の目印を取り除く", async (action) => {
    tabStore.addOrActivate({ id: "a", path: "/a.md", title: "a.md" });
    splitView();
    const { container } = render(WorkspaceView, { ready: true });
    expect(screen.getAllByText("操作中")).toHaveLength(2);
    if (action === "解除") unsplitView();
    else tabStore.close(tabStore.activeTabId!);
    await tick();
    expect(screen.queryByText("操作中")).toBeNull();
    expect(container.querySelector(".pane-active, .split")).toBeNull();
    const pane = screen.getByRole("region", { name: "左ペイン" });
    expect(pane).not.toHaveAttribute("aria-describedby");
    expect(within(pane).getByRole("button", { current: "page" })).toHaveTextContent("a.md");
  });

  it.each([0, 1])("分割復元時は保存された操作側（index %i）を示す", async (activePaneIndex) => {
    vi.spyOn(security, "authorizePath").mockResolvedValue(true);
    vi.spyOn(files, "openMarkdownFile").mockImplementation(async (path, target) => {
      tabStore.forPane(target!.paneId!).addOrActivate({ id: path, path, title: path });
      return true;
    });
    await restoreSessionSnapshot({
      schemaVersion: 2,
      workspace: {
        panes: ["a.md", "b.md"].map((path) => ({
          tabs: [{ path, pinned: false }],
          activeIndex: 0,
        })),
        activePaneIndex,
        splitRatio: 0.6,
      },
    });
    render(WorkspaceView, { ready: true });
    const panes = screen.getAllByRole("region", { name: /ペイン/ });
    expectActive(panes[activePaneIndex], panes[1 - activePaneIndex], "操作中");
  });
});
