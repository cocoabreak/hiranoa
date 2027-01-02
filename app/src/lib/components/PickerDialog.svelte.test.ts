import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PickerDialog from "./PickerDialog.svelte";

const messages = {
  title: "Quick Open",
  placeholder: "Type a file name",
  loadingMessage: "Loading",
  emptyMessage: "Empty",
  noResultsMessage: "No results",
};

describe("PickerDialog", () => {
  it("filters safely and selects with the keyboard", async () => {
    const onselect = vi.fn();
    const { container } = render(PickerDialog, {
      ...messages,
      items: [
        { id: "unsafe", label: '<img src=x onerror="alert(1)">.md' },
        { id: "guide", label: "Guide.md", detail: "docs/Guide.md" },
      ],
      onselect,
      onclose: vi.fn(),
    });
    const input = screen.getByRole("combobox");

    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x/)).toBeTruthy();

    await fireEvent.input(input, { target: { value: "guide" } });
    await fireEvent.keyDown(input, { key: "Enter" });

    expect(onselect).toHaveBeenCalledWith(expect.objectContaining({ id: "guide" }));
  });

  it("moves the active option and closes with Escape", async () => {
    const onselect = vi.fn();
    const onclose = vi.fn();
    render(PickerDialog, {
      ...messages,
      items: [
        { id: "one", label: "One" },
        { id: "two", label: "Two" },
      ],
      onselect,
      onclose,
    });
    const input = screen.getByRole("combobox");

    await fireEvent.keyDown(input, { key: "ArrowDown" });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onselect).toHaveBeenCalledWith(expect.objectContaining({ id: "two" }));

    await fireEvent.keyDown(input, { key: "Escape" });
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("skips disabled options only on explicit keyboard navigation", async () => {
    const onselect = vi.fn();
    render(PickerDialog, {
      ...messages,
      items: [
        { id: "one", label: "One", disabled: true },
        { id: "two", label: "Two" },
        { id: "three", label: "Three" },
      ],
      onselect,
      onclose: vi.fn(),
    });
    const input = screen.getByRole("combobox");

    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onselect).not.toHaveBeenCalled();
    await fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveAttribute("aria-activedescendant", "picker-result-2");
    await fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", "picker-result-1");
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onselect).toHaveBeenCalledWith(expect.objectContaining({ id: "two" }));
  });

  it("leaves arrows and Enter to the IME during composition", async () => {
    const onselect = vi.fn();
    render(PickerDialog, {
      ...messages,
      items: [
        { id: "one", label: "One" },
        { id: "two", label: "Two" },
      ],
      onselect,
      onclose: vi.fn(),
    });
    const input = screen.getByRole("combobox");
    await fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onselect).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("aria-activedescendant", "picker-result-0");
  });
});

describe("Reading Guide announcement lifetime", () => {
  const guide = {
    summary: "One match",
    spoken: "One suggestion. Start.md.",
    notice: "Part of this folder was scanned.",
    lang: "en",
    describeCandidate: () => "Start.md",
  };
  const props = {
    ...messages,
    items: [{ id: "start", label: "Start.md" }],
    guide,
    onselect: vi.fn(),
    onclose: vi.fn(),
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not refer to a missing row or accept it while loading", async () => {
    const { rerender } = render(PickerDialog, { ...props, loading: true });
    const input = screen.getByRole("combobox");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    expect(screen.queryByRole("option")).toBeNull();
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onselect).not.toHaveBeenCalled();
    await rerender({ loading: false });
    expect(input).toHaveAttribute("aria-activedescendant", screen.getByRole("option").id);
  });

  it("keeps the single candidate announcement when Shift+Tab wraps to the row", async () => {
    render(PickerDialog, props);
    await tick();
    const input = screen.getByRole("combobox");
    await fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("option")).toHaveFocus();
    await vi.advanceTimersByTimeAsync(500);
    expect(screen.getByRole("status")).toHaveTextContent(/^Start\.md$/);
  });

  it.each(["type", "compose", "navigate", "reload", "close"])(
    "cancels pending speech on %s",
    async (action) => {
      const { rerender, unmount } = render(PickerDialog, props);
      await tick();
      const input = screen.getByRole("combobox");
      const live = screen.getByRole("status");
      expect(input).toHaveFocus();
      expect(live.textContent).toBe("");
      if (action === "type") await fireEvent.input(input, { target: { value: "S" } });
      if (action === "compose") await fireEvent.compositionStart(input);
      if (action === "navigate") {
        await rerender({ items: [...props.items, { id: "other", label: "Other.md" }] });
        screen.getAllByRole("option")[1].focus();
      }
      if (action === "reload") await rerender({ loading: true });
      if (action === "close") unmount();
      await vi.advanceTimersByTimeAsync(500);
      expect(live.textContent).toBe("");
      if (action === "reload") {
        await rerender({ loading: false, guide: { ...guide, spoken: "New result", notice: "" } });
        await vi.advanceTimersByTimeAsync(500);
        expect(live.textContent).toBe("New result");
      }
    }
  );
});
