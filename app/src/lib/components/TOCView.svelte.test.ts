import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceStore } from "$lib/stores/workspace.svelte";
import { tocStore } from "$lib/stores/toc.svelte";
import {
  readingPositionStore as positions,
  type ReadingView,
} from "$lib/stores/reading-position.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import { historyStore } from "$lib/stores/history.svelte";
import { contentStore } from "$lib/stores/content.svelte";
import { tabStore } from "$lib/stores/tab.svelte";
import Titlebar from "./Titlebar.svelte";
import { tick } from "svelte";
import { listPaletteCommands } from "$lib/commands/registry";
import "$lib/commands/builtin";
import CommandPalette from "./CommandPalette.svelte";
import TOCView from "./TOCView.svelte";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isMaximized: async () => false, onResized: async () => vi.fn() }),
}));

beforeEach(() => i18n.setLocale("ja"));
afterEach(() => {
  workspaceStore.reset();
  i18n.setLocale("ja");
});

describe("目次と戻る・進む", () => {
  function attach() {
    const pane = workspaceStore.activePaneId;
    const tab = { id: "a", path: "one.md", title: "one.md" };
    tabStore.addOrActivate(tab);
    historyStore.record(tab);
    const view: ReadingView = {
      tabId: tab.id,
      documentId: tab.path,
      mode: "rendered",
      revision: 0,
      current: () => true,
      documentFocus: { remember: vi.fn(), preferred: vi.fn(), focus: vi.fn(), resume: vi.fn() },
      blocks: { identify: vi.fn(), find: vi.fn() },
      presented: true,
      startSearch: vi.fn(),
      scrollToMatch: vi.fn(),
      stopSearchMove: vi.fn(),
      trackAnchor: vi.fn(),
      retainSearchBlock: vi.fn(),
      finishSearch: vi.fn(),
      capture: () => ({ top: 0, heading: "" }),
      interrupt: vi.fn(),
      leave: vi.fn(),
      jump: () => {
        historyStore.jump(
          tab,
          { revision: 0, position: { top: 50, heading: "intro" }, heading: "時計を二度写す" },
          { revision: 0, position: { top: 210, heading: "photos" }, heading: "写真の仕分け" }
        );
        return true;
      },
      restore: vi.fn(),
      reflow: vi.fn(),
      navigate: vi.fn(() => {
        const arrival = historyStore.arrival(tab);
        return !!arrival && historyStore.confirm(arrival.travel);
      }),
    };
    positions.attach(pane, view);
    tocStore.setHeadings([{ id: "intro", text: "時計を二度写す", level: 3 }]);
    return view;
  }

  it("初めて作るペインで最初の目次移動から有効になる", async () => {
    workspaceStore.reset();
    render(Titlebar);
    const back = screen.getByRole("button", { name: "戻る" });
    expect(back).toBeDisabled();
    attach();
    positions.jump(workspaceStore.activePaneId, document.createElement("h2"));
    await tick();
    expect(back).toBeEnabled();
    expect(back).toHaveAccessibleDescription("時計を二度写す");
  });

  it("専用ボタンとコマンドを廃止し、タイトルバーとパレットで同じ移動先を操作する", async () => {
    const pane = workspaceStore.activePaneId;
    const view = attach();
    const { container } = render(TOCView);
    expect(container.querySelector(".toc-return")).toBeNull();
    expect(screen.queryByRole("button", { name: "移動前に戻る" })).not.toBeInTheDocument();
    render(Titlebar);
    const back = screen.getByRole("button", { name: "戻る" });
    const forward = screen.getByRole("button", { name: "進む" });
    const commands = () => listPaletteCommands().map((c) => c.id);
    expect(back).toBeDisabled();
    expect(forward).toBeDisabled();
    expect(commands()).not.toContain("nav.back");
    positions.jump(pane, document.createElement("h2"));
    await tick();
    expect(back).toBeEnabled();
    expect(back).toHaveAccessibleDescription("時計を二度写す");
    expect(back.getAttribute("title")).toBe("戻る（Alt+←）\n時計を二度写す");
    expect(commands()).not.toContain("toc.returnToPosition");
    expect(commands()).toContain("nav.back");
    const other = workspaceStore.addPane()!;
    workspaceStore.activate(other);
    await tick();
    expect(back).toBeDisabled();
    expect(back).not.toHaveAttribute("aria-describedby");
    workspaceStore.activate(pane);
    i18n.setLocale("en");
    await tick();
    expect(back).toHaveAccessibleName("Back");
    expect(back).toHaveAccessibleDescription("時計を二度写す");
    await fireEvent.click(back);
    expect(view.navigate).toHaveBeenCalledOnce();
    expect(back).toBeDisabled();
    expect(forward).toHaveAccessibleDescription("写真の仕分け");
    expect(commands()).not.toContain("nav.back");
    expect(commands()).toContain("nav.forward");
    await fireEvent.click(forward);
    expect(view.navigate).toHaveBeenCalledTimes(2);
    expect(forward).toBeDisabled();
  });

  it("目次の表示に関係なくパレットの戻るから実行できる", async () => {
    const view = attach();
    positions.jump(workspaceStore.activePaneId, document.createElement("h2"));
    render(CommandPalette);
    const input = screen.getByRole("combobox");
    await fireEvent.input(input, { target: { value: "nav.back" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await tick();
    expect(view.navigate).toHaveBeenCalledOnce();
  });

  it("別文書にはファイル名を添え、未確認の版では見出しを出さない", async () => {
    const a = { id: "a", path: "secret/one.md", title: "one.md" },
      b = { id: "b", path: "two.md", title: "two.md" };
    const long = "見出し".repeat(40) + "<em>そのまま</em>";
    tabStore.addOrActivate(a);
    historyStore.record(a);
    historyStore.update(a, { revision: 0, heading: long, position: { top: 15, heading: "a" } });
    tabStore.addOrActivate(b);
    historyStore.record(b);
    render(Titlebar);
    const back = screen.getByRole("button", { name: "戻る" });
    expect(back).toHaveAccessibleDescription("one.md、" + long);
    expect(back.title).not.toContain("secret");
    expect(document.querySelector("#nav-back-detail em")).toBeNull();
    contentStore.set(a.path, { raw: "new", safeOutline: [], safeOutlineTruncated: false });
    await tick();
    expect(back).toHaveAccessibleDescription("one.md");
    tabStore.close(a.id);
    await tick();
    expect(back).toHaveAccessibleDescription("one.md");
    contentStore.delete(a.path);
  });
  it("右クリックや無効な移動でドロワーを閉じず、有効な選択だけを確定する", async () => {
    const view = attach();
    const jump = vi.spyOn(view, "jump").mockReturnValueOnce(false).mockReturnValue(true);
    const onselect = vi.fn();
    const root = document.createElement("main");
    const target = document.createElement("h3");
    target.id = "intro";
    root.append(target);
    workspaceStore.setRoot(workspaceStore.activePaneId, root);
    tocStore.setActiveId("previous");
    render(TOCView, { onselect, drawer: true });
    const entry = screen.getByRole("button", { name: "時計を二度写す" });
    entry.focus();
    await fireEvent.contextMenu(entry);
    expect(jump).not.toHaveBeenCalled();
    await fireEvent.click(entry);
    expect(jump).toHaveBeenCalledWith(target, true);
    expect(entry).toHaveFocus();
    expect(tocStore.activeId).toBe("previous");
    expect(onselect).not.toHaveBeenCalled();
    await fireEvent.click(entry);
    expect(tocStore.activeId).toBe("intro");
    expect(onselect).toHaveBeenCalledOnce();
  });

  it("見出し選択後にonselectを呼び出す", async () => {
    const onselect = vi.fn();
    const target = document.createElement("div");
    target.id = "section-one";
    target.scrollIntoView = vi.fn();
    const root = document.createElement("main");
    root.append(target);
    document.body.append(root);
    workspaceStore.setRoot(workspaceStore.activePaneId, root);
    tocStore.setHeadings([{ id: target.id, text: "Section one", level: 1 }]);

    render(TOCView, { onselect });
    await fireEvent.click(screen.getByRole("button", { name: "Section one" }));

    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth" });
    expect(tocStore.activeId).toBe(target.id);
    expect(onselect).toHaveBeenCalledOnce();
  });
});
