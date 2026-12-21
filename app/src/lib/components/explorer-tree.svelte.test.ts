import { render, fireEvent, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { explorerStore as store } from "$lib/stores/explorer.svelte";
import { settingsStore } from "$lib/stores/settings.svelte";
import { i18n } from "$lib/i18n/index.svelte";
import type { FileEntry } from "$lib/types";
import FileTree from "./FileTree.svelte";

function entry(path: string, children?: FileEntry[]): FileEntry {
  const name = path.split("/").at(-1)!;
  return {
    path,
    name,
    document: { sourceId: "notes", path },
    isDir: !!children,
    isHidden: name.startsWith("."),
    children,
  };
}

const item = (name: string) => screen.getByRole("treeitem", { name });
const key = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const current = () => screen.getAllByRole("treeitem").filter((node) => node.tabIndex === 0);

function setup(names: string[]) {
  store.setRoot("root", [
    entry(
      "notes",
      names.map((name) => entry("notes/" + name))
    ),
    entry("last.md"),
  ]);
  store.expandDir("notes");
  return render(FileTree);
}

describe("エクスプローラーの表示順とフォーカス", () => {
  afterEach(() => {
    store.clear();
    if (settingsStore.settings.showHiddenFiles) settingsStore.toggleHiddenFiles();
  });

  it("表示中の兄弟の件数と階層を伝え、端で循環しない", async () => {
    setup(["a.md", ".hidden.md", "b.md"]);
    const root = item("notes");
    expect(current()).toEqual([root]);
    expect(root).toHaveAttribute("aria-expanded", "true");
    expect(root).toHaveAttribute("aria-level", "1");
    root.focus();
    await key("ArrowUp");
    expect(root).toHaveFocus();
    await key("ArrowRight");
    expect(item("a.md")).toHaveFocus();
    await key("ArrowDown");
    const b = item("b.md");
    expect(b).toHaveFocus();
    expect(b).toHaveAttribute("aria-level", "2");
    expect(b).toHaveAttribute("aria-setsize", "2");
    expect(b).toHaveAttribute("aria-posinset", "2");
    expect(b).not.toHaveAttribute("aria-expanded");
    await key("ArrowRight");
    expect(b).toHaveFocus();
    await key("End");
    await key("ArrowDown");
    expect(item("last.md")).toHaveFocus();
    await key("Home");
    expect(root).toHaveFocus();
  });

  it.each([
    ["Home", "notes"],
    ["End", "last.md"],
  ])("%s は同じ行でも再表示し、監視更新だけではスクロールしない", async (command, name) => {
    setup(["a"]);
    const node = item(name);
    node.focus();
    const scroll = vi.fn();
    node.firstElementChild!.scrollIntoView = scroll;
    store.mergeLevel("notes", [entry("notes/a"), entry("notes/b")]);
    await tick();
    expect(scroll).not.toHaveBeenCalled();
    await key(command);
    expect(node).toHaveFocus();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
  });

  it("挿入では同じ行、削除では次、前、親に復帰する", async () => {
    setup(["b", "c"]);
    item("b").focus();
    for (const [names, expected] of [
      [["a", "b", "c"], "b"],
      [["a", "c"], "c"],
      [["a"], "a"],
      [[], "notes"],
    ] as const) {
      store.mergeLevel(
        "notes",
        names.map((n) => entry("notes/" + n))
      );
      await tick();
      expect(item(expected)).toHaveFocus();
      expect(current()).toEqual([item(expected)]);
    }
  });

  it("非表示への変更、親ごとの削除、全件削除と追加に追従する", async () => {
    settingsStore.toggleHiddenFiles();
    setup([".hidden.md", "b.md"]);
    item(".hidden.md").focus();
    settingsStore.toggleHiddenFiles();
    await tick();
    expect(item("b.md")).toHaveFocus();
    store.mergeLevel("root", [entry("last.md")]);
    await tick();
    expect(item("last.md")).toHaveFocus();
    store.mergeLevel("root", []);
    await tick();
    expect(item(i18n.m.sidebar.emptyFolder)).toHaveFocus();
    store.mergeLevel("root", [entry("new.md")]);
    await tick();
    expect(item("new.md")).toHaveFocus();
  });

  it("パネルの再表示では位置を保ち、外部にいる間は復帰先だけ更新する", async () => {
    const view = setup(["a", "b"]);
    item("b").focus();
    view.unmount();
    render(FileTree);
    expect(current()).toEqual([item("b")]);
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      store.mergeLevel("notes", [entry("notes/a")]);
      await tick();
      expect(current()).toEqual([item("a")]);
      expect(outside).toHaveFocus();
      store.setRoot("other", [entry("start"), entry("notes/a")]);
      await tick();
      expect(current()).toEqual([item("start")]);
      expect(outside).toHaveFocus();
    } finally {
      outside.remove();
    }
  });

  it("取得完了で子へ自動移動せず、空と読み込み中を区別する", async () => {
    setup([]);
    const root = item("notes");
    root.focus();
    const request = store.beginDirLoad("notes")!;
    await tick();
    expect(root).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent(i18n.m.common.loading);
    store.finishDirLoad("notes", request);
    await tick();
    expect(root).toHaveAccessibleDescription(i18n.m.sidebar.emptyFolder);
    await key("ArrowRight");
    expect(root).toHaveFocus();
    store.setChildren("notes", [entry("notes/a")]);
    await tick();
    expect(root).toHaveFocus();
    await key("ArrowRight");
    expect(item("a")).toHaveFocus();
  });
});
