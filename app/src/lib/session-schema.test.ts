import { describe, expect, it } from "vitest";
import { fitSession, normalizeSession } from "./session-schema";

describe("workspace session input", () => {
  const anchor = {
    digest: "1".repeat(64),
    tag: "P",
    block: 3,
    line: 4,
    blockY: -12,
    y: 4,
    offset: 5,
  };
  it("不正な読書位置だけを破棄し、同じタブのモード別数値を保つ", () => {
    for (const bad of [
      { digest: "短い" },
      { tag: "SCRIPT" },
      { before: "text" },
      { block: -1 },
      { offset: 0x100000000 },
      { y: null },
      { line: 0 },
      { ratio: 0.25 },
      { end: false },
      { tag: "mermaid", ratio: 2 },
    ]) {
      const { workspace } = normalizeSession({
        schemaVersion: 2,
        workspace: {
          panes: [
            {
              tabs: [
                {
                  path: "a.md",
                  scrollPositions: { rendered: 75, source: 52 },
                  readingAnchor: { ...anchor, ...bad },
                },
                { path: "b.md", scrollPositions: { rendered: 22 }, readingAnchor: anchor },
              ],
            },
          ],
        },
      });
      const tabs = workspace!.panes[0].tabs;
      expect(tabs[0].readingAnchor).toBeUndefined();
      expect(tabs[0].scrollPositions).toEqual({ rendered: 75, source: 52 });
      expect(tabs[1].readingAnchor).toEqual(anchor);
    }
  });
  it("容量上限を超えるときだけ追加項目を除く", () => {
    const tabs = Array.from({ length: 100 }, () => ({
      path: "a".repeat(10350),
      pinned: false,
      scrollPositions: { rendered: 53 },
      readingAnchor: anchor,
    }));
    const session = {
      schemaVersion: 2,
      workspace: { panes: [{ tabs }], activePaneIndex: 0, splitRatio: 0.5 },
    };
    expect(normalizeSession(session)).toEqual({});
    const result = normalizeSession(fitSession(session)).workspace!.panes[0].tabs;
    expect(result).toHaveLength(100);
    expect(result[99].readingAnchor).toBeUndefined();
    expect(result[99].scrollPositions).toEqual({ rendered: 53 });
  });
  it("旧形式の移行では読書位置の追加情報を採用しない", () => {
    const session = normalizeSession({
      tabs: [{ path: "a.md", scrollPositions: { rendered: 75 }, readingAnchor: anchor }],
    });
    const tab = session.workspace!.panes[0].tabs[0];
    expect(tab.scrollPositions).toEqual({ rendered: 75 });
    expect(tab).not.toHaveProperty("readingAnchor");
  });
  it("旧形式を1ペインへ移行して危険なrenderModeを引き継がない", () => {
    const session = normalizeSession({
      tabs: [
        {
          path: "D:/notes/a.md",
          pinned: true,
          renderMode: "full",
          viewMode: "source",
          scrollPositions: { rendered: -1, source: 80 },
        },
      ],
      activeIndex: 0,
      search: { open: true, query: "needle", useRegex: false },
    });
    expect(session.workspace?.panes[0]).toMatchObject({
      activeIndex: 0,
      tabs: [
        {
          path: "D:/notes/a.md",
          pinned: true,
          viewMode: "source",
          scrollPositions: { source: 80 },
        },
      ],
    });
    expect(session.workspace?.panes[0].tabs[0]).not.toHaveProperty("renderMode");
  });
  it("将来版・3ペイン・過剰なデータからファイルを開かない", () => {
    expect(
      normalizeSession({
        schemaVersion: 3,
        workspace: { panes: [{ tabs: [{ path: "D:/notes/a.md" }] }] },
      }).workspace
    ).toBeUndefined();
    expect(
      normalizeSession({ schemaVersion: 2, workspace: { panes: [{}, {}, {}] } }).workspace
    ).toBeUndefined();
    expect(normalizeSession({ tabs: [], extra: "a".repeat(1024 * 1024) })).toEqual({});
  });
  it("2ペイン合計100タブ・比率・検索文字数の制限を維持する", () => {
    const tabs = Array.from({ length: 60 }, () => ({ path: "D:/notes/a.md" }));
    const session = normalizeSession({
      schemaVersion: 2,
      workspace: {
        panes: [{ tabs }, { tabs, search: { query: "a".repeat(20000) } }],
        splitRatio: 0.99,
        activePaneIndex: 1,
      },
    });
    expect(session.workspace?.panes.map((pane) => pane.tabs.length)).toEqual([60, 40]);
    expect(session.workspace?.splitRatio).toBe(0.8);
    expect(session.workspace?.panes[1].search?.query).toHaveLength(10000);
  });
});
