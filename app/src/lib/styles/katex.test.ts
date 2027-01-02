import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./katex.scss?inline", () => ({ default: ".katex { color: inherit; }" }));

describe("数式の組版", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    document.head.querySelectorAll("style").forEach((style) => style.remove());
  });

  it("並行要求を一度にまとめ、先に読み込んだカスタム CSS を優先する", async () => {
    const { ensureKatexStyles } = await import("./katex");
    const custom = document.createElement("style");
    custom.id = "custom-user-css";
    document.head.append(custom);
    const first = ensureKatexStyles();
    expect(ensureKatexStyles()).toBe(first);
    await first;
    await ensureKatexStyles();
    expect(custom.previousElementSibling?.textContent).toBe(".katex { color: inherit; }");
    expect(document.head.querySelectorAll("style")).toHaveLength(2);
  });

  it("組版の準備に失敗しても閲覧を続け、次の要求で再試行できる", async () => {
    const { ensureKatexStyles } = await import("./katex");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(document.head, "insertBefore").mockImplementationOnce(() => {
      throw new Error("failed");
    });
    await ensureKatexStyles();
    expect(warn).toHaveBeenCalledOnce();
    expect(document.head.querySelector("style")).toBeNull();
    await ensureKatexStyles();
    expect(document.head.querySelector("style")?.textContent).toContain(".katex");
  });
});
