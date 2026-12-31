import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { i18n } from "$lib/i18n/index.svelte";
import { settingsStore as settings } from "$lib/stores/settings.svelte";
import { saveSettings } from "$lib/settings-store";
import { panelLayout } from "$lib/panel-width";
import PanelWidthDialog from "./PanelWidthDialog.svelte";

vi.mock("$lib/settings-store", () => ({ saveSettings: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
  i18n.setLocale("ja");
  settings.setSidebarWidth(224);
  settings.setTocWidth(208);
});
afterEach(() => {
  cleanup();
  i18n.setLocale("ja");
  settings.setSidebarWidth(224);
  settings.setTocWidth(208);
});

function show(contentWidth = 651) {
  const limits = panelLayout({
    contentWidth,
    narrowToc: contentWidth < 951,
    sidebarVisible: true,
    tocVisible: true,
    sidebarWidth: settings.settings.sidebarWidth,
    tocWidth: settings.settings.tocWidth,
    split: false,
  });
  const onclose = vi.fn();
  const result = render(PanelWidthDialog, { limits, onclose });
  return { ...result, onclose };
}
const button = (name: string) => screen.getByRole("button", { name });

describe("パネル幅の調整", () => {
  it("上限でもフォーカスを保ち、逆方向と既定幅へ戻せる", async () => {
    show();
    await tick();
    const wider = button("サイドバー 広げる");
    wider.focus();
    for (let i = 0; i < 6; i++) await fireEvent.click(wider);
    expect(wider).toHaveFocus();
    expect(wider).toHaveAttribute("aria-disabled", "true");
    expect(settings.settings.sidebarWidth).toBe(271);
    expect(saveSettings).toHaveBeenCalledTimes(5);
    await fireEvent.click(button("サイドバー 狭める"));
    expect(settings.settings.sidebarWidth).toBe(261);
    await fireEvent.click(button("サイドバー 既定に戻す"));
    expect(settings.settings.sidebarWidth).toBe(224);
    expect(settings.settings.tocWidth).toBe(208);
  });
  it("境界が消えていた保存幅を直し、一時表示しかできない場合も既定値を保存する", async () => {
    settings.setSidebarWidth(296);
    settings.setTocWidth(408);
    show();
    expect(button("目次・注釈 広げる")).toHaveAttribute("aria-disabled", "true");
    expect(button("サイドバー 広げる")).toHaveAttribute("aria-disabled", "true");
    await fireEvent.click(button("サイドバー 既定に戻す"));
    await fireEvent.click(button("目次・注釈 既定に戻す"));
    expect(settings.settings).toMatchObject({ sidebarWidth: 224, tocWidth: 208 });
    expect(saveSettings).toHaveBeenCalledTimes(2);
  });
  it("両方が常設できる端で既定幅が収まらないときは上限まで戻す", async () => {
    settings.setSidebarWidth(430);
    settings.setTocWidth(160);
    show(951);
    expect(button("目次・注釈 狭める")).toHaveAttribute("aria-disabled", "true");
    await fireEvent.click(button("目次・注釈 上限に戻す"));
    expect(settings.settings.tocWidth).toBe(181);
    expect(settings.settings.sidebarWidth).toBe(430);
  });
  it("英語で操作し、Esc で閉じると起点へ戻る", async () => {
    i18n.setLocale("en");
    const origin = document.createElement("button");
    document.body.append(origin);
    origin.focus();
    try {
      const { onclose, unmount } = show(951);
      await tick();
      expect(screen.getByRole("dialog", { name: "Adjust panel widths" })).toContainElement(
        document.activeElement as HTMLElement
      );
      await fireEvent.click(button("Outline and notes Wider"));
      expect(settings.settings.tocWidth).toBe(218);
      await fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(onclose).toHaveBeenCalledOnce();
      unmount();
      expect(origin).toHaveFocus();
    } finally {
      origin.remove();
    }
  });
});
