import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import CommandPalette from "./CommandPalette.svelte";
import { registerCommand } from "$lib/commands/registry";
import { pickerStore } from "$lib/stores/picker.svelte";
import { i18n } from "$lib/i18n/index.svelte";

afterEach(() => pickerStore.close());

describe("CommandPalette", () => {
  it("searches visible commands by id and runs the selection after closing", async () => {
    i18n.setLocale("ja");
    const run = vi.fn();
    registerCommand({ id: "test.paletteCommand", label: () => "対象コマンド", run });
    registerCommand({ id: "test.internalCommand", run: vi.fn() });
    pickerStore.openCommandPalette();
    render(CommandPalette);

    const input = screen.getByRole("combobox");
    await fireEvent.input(input, { target: { value: "paletteCommand" } });
    expect(screen.getByText("対象コマンド")).toBeInTheDocument();
    expect(screen.queryByText("test.internalCommand")).not.toBeInTheDocument();

    await fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(pickerStore.mode).toBeNull();
  });

  it("keeps a disabled command visible and the palette open on click or Enter", async () => {
    const run = vi.fn();
    const id = "test.disabledCommand";
    registerCommand({ id, label: () => "無効なコマンド", enabled: () => false, run });
    pickerStore.openCommandPalette();
    render(CommandPalette);

    const input = screen.getByRole("combobox");
    await fireEvent.input(input, { target: { value: id } });
    const option = screen.getByRole("option");
    expect(option).toBeDisabled();
    expect(option).toHaveAttribute("aria-selected", "false");
    await fireEvent.click(option);
    await fireEvent.keyDown(input, { key: "ArrowDown" });
    await fireEvent.keyDown(input, { key: "Enter" });

    expect(run).not.toHaveBeenCalled();
    expect(pickerStore.mode).toBe("commandPalette");
  });

  it("runs an enabled command by click without typing", async () => {
    const run = vi.fn();
    registerCommand({ id: "test.click", label: () => "クリックで実行", enabled: () => true, run });
    pickerStore.openCommandPalette();
    render(CommandPalette);

    await fireEvent.click(screen.getByRole("option", { name: /クリックで実行/ }));

    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(pickerStore.mode).toBeNull();
  });
});
