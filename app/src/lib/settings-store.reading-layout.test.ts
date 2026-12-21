import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { loadSettings, saveSettings } from "$lib/settings-store";
import { settingsStore } from "$lib/stores/settings.svelte";
import { DEFAULT_READING_LAYOUT, READING_CHOICES } from "$lib/reading-layout";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => {
  settingsStore.setReadingLayout(DEFAULT_READING_LAYOUT);
  vi.mocked(invoke).mockReset();
});

it("全27通りの組み合わせを変更せずに読み書きする", async () => {
  for (const lineHeight of READING_CHOICES.lineHeight) {
    for (const letterSpacing of READING_CHOICES.letterSpacing) {
      for (const maxWidth of READING_CHOICES.maxWidth) {
        const readingLayout = { lineHeight, letterSpacing, maxWidth };
        vi.mocked(invoke).mockResolvedValueOnce({ settings: { readingLayout } });
        await loadSettings();
        expect(settingsStore.settings.readingLayout).toEqual(readingLayout);
        await saveSettings();
        expect(invoke).toHaveBeenLastCalledWith("save_app_state", {
          kind: "settings",
          value: { settings: expect.objectContaining({ readingLayout }) },
        });
      }
    }
  }
});

it.each([
  [undefined, DEFAULT_READING_LAYOUT],
  [null, DEFAULT_READING_LAYOUT],
  [[640], DEFAULT_READING_LAYOUT],
  [
    { lineHeight: "2.1", letterSpacing: false, maxWidth: 640, extra: "custom" },
    { lineHeight: 1.75, letterSpacing: 0, maxWidth: 640 },
  ],
  [
    { lineHeight: 1.9, letterSpacing: 0.06, maxWidth: "640px; color: red" },
    { lineHeight: 1.9, letterSpacing: 0.06, maxWidth: 790 },
  ],
  [{ lineHeight: 1, letterSpacing: 0.13, maxWidth: 1920 }, DEFAULT_READING_LAYOUT],
] as const)(
  "欠落と不正値は項目ごとに標準に戻し、未知のキーを落とす (%j)",
  async (readingLayout, expected) => {
    settingsStore.setReadingLayout({ lineHeight: 2.1, letterSpacing: 0.12, maxWidth: 960 });
    vi.mocked(invoke).mockResolvedValueOnce({ settings: { readingLayout } });
    await loadSettings();
    expect(settingsStore.settings.readingLayout).toEqual(expected);
  }
);
