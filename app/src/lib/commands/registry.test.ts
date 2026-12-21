import { describe, expect, it, vi } from "vitest";
import { listPaletteCommands, registerCommand, runCommand } from "./registry";

describe("command registry", () => {
  it("exposes only commands with a current dynamic label", () => {
    let label = "最初の名前";
    registerCommand({ id: "test.visible", label: () => label, run: () => {} });
    registerCommand({ id: "test.internal", run: () => {} });
    registerCommand({ id: "test.hidden", label: () => null, run: () => {} });

    expect(listPaletteCommands()).toContainEqual({ id: "test.visible", label: "最初の名前" });
    expect(listPaletteCommands().some((command) => command.id === "test.internal")).toBe(false);
    expect(listPaletteCommands().some((command) => command.id === "test.hidden")).toBe(false);

    label = "変更後の名前";
    expect(listPaletteCommands()).toContainEqual({ id: "test.visible", label: "変更後の名前" });
  });

  it("runs the registered command", () => {
    const run = vi.fn();
    registerCommand({ id: "test.run", label: () => "Run", run });
    runCommand("test.run");
    expect(run).toHaveBeenCalledOnce();
  });

  it("refreshes palette availability without blocking direct command dispatch", () => {
    let enabled = false;
    const run = vi.fn();
    const item = { id: "test.dynamic", label: "Dynamic" };
    registerCommand({ id: item.id, label: () => item.label, enabled: () => enabled, run });

    expect(listPaletteCommands()).toContainEqual({ ...item, disabled: true });
    runCommand(item.id);
    expect(run).toHaveBeenCalledOnce();

    enabled = true;
    expect(listPaletteCommands()).toContainEqual(item);
  });
});
