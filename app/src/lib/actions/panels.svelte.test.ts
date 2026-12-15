import { beforeEach, describe, expect, it, vi } from "vitest";
import { panels } from "./panels.svelte";
import { saveSettings } from "$lib/settings-store";
import { uiStore } from "$lib/stores/ui.svelte";
import { settingsStore } from "$lib/stores/settings.svelte";
import { globalSearchStore } from "$lib/stores/global-search.svelte";
import { explorerStore } from "$lib/stores/explorer.svelte";
import { tabStore } from "$lib/stores/tab.svelte";

vi.mock("$lib/settings-store", () => ({ saveSettings: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  panels.layout(false, false);
  panels.dismissTemporary();
  panels.closeTocDrawer();
  settingsStore.setSidebarVisible(true);
  if (!settingsStore.settings.tocVisible) settingsStore.toggleToc();
  uiStore.setSidebarActiveTab("explorer");
  for (const tab of tabStore.tabs) tabStore.close(tab.id);
  explorerStore.clear();
});

describe("アクティビティバーとパネル", () => {
  it("ホームでは同じボタンを押すと閉じ、検索ボタンは検索欄にフォーカスを要求する", () => {
    const tick = globalSearchStore.focusTick;
    expect(panels.visible).toBe(false);
    panels.toggleSidebar("search");
    expect(panels.visible).toBe(true);
    expect(globalSearchStore.focusTick).toBe(tick + 1);
    panels.toggleSidebar("recent");
    expect(uiStore.sidebarActiveTab).toBe("recent");
    expect(panels.visible).toBe(true);
    panels.toggleSidebar("recent");
    expect(panels.visible).toBe(false);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("通常表示の開閉は記憶し、ファイル・フォルダーを閉じるとホームに戻る", () => {
    explorerStore.setRoot("/notes", []);
    expect(panels.visible).toBe(true);
    panels.toggleSidebar();
    expect(settingsStore.settings.sidebarVisible).toBe(false);
    panels.show("links");
    expect(uiStore.sidebarActiveTab).toBe("links");
    expect(saveSettings).toHaveBeenCalledTimes(2);
    explorerStore.clear();
    expect(panels.visible).toBe(false);
  });

  it("狭い画面では左右の一時表示が重ならず、幅を戻すと保存済みの表示に戻る", () => {
    tabStore.addOrActivate({ id: "main", path: "/notes/readme.md", title: "readme.md" });
    panels.layout(true, true);
    expect(panels.visible).toBe(false);
    panels.show("explorer");
    expect(panels.visible).toBe(true);
    panels.selectToc("notes");
    expect(panels.tocDrawerOpen).toBe(true);
    expect(panels.visible).toBe(false);
    panels.toggleSidebar("links");
    expect(panels.tocDrawerOpen).toBe(false);
    panels.toggleToc();
    expect(panels.visible).toBe(false);
    expect(panels.tocDrawerOpen).toBe(true);
    panels.layout(false, false);
    expect(panels.visible).toBe(true);
    expect(panels.tocDrawerOpen).toBe(false);
    expect(saveSettings).not.toHaveBeenCalled();
  });
});
