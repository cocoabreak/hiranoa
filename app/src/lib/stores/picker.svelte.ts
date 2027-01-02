export type PickerMode = "quickOpen" | "commandPalette" | "readingGuide";

function createPickerStore() {
  let mode = $state<PickerMode | null>(null);

  return {
    get mode() {
      return mode;
    },
    openQuickOpen() {
      mode = "quickOpen";
    },
    openReadingGuide() {
      mode = "readingGuide";
    },
    openCommandPalette() {
      mode = "commandPalette";
    },
    close() {
      mode = null;
    },
  };
}

export const pickerStore = createPickerStore();
