import { describe, it, expect } from "vitest";
import {
  indexText,
  locate,
  parseExport,
  serializeExport,
  upgradeLegacyNote,
  type Annotation,
} from "./annotations";

function page(html: string) {
  const main = document.createElement("main");
  main.innerHTML = html;
  return { main, index: indexText(main) };
}

describe("reading annotations", () => {
  const original = page("<h1>設定</h1><p>反映は<strong>翌日</strong>からです。</p>");
  const range = document.createRange();
  range.selectNodeContents(original.main.querySelector("strong")!);
  const anchor = original.index.capture(range, "a".repeat(64))!;
  it("recovers a selection after paragraphs are inserted or formatting changes", () => {
    const { index } = page("<h1>設定</h1><p>新しい段落</p><p>反映は翌日からです。</p>");
    const position = locate(index, anchor, "b".repeat(64))!;
    expect(index.range(position, anchor.quote.length)?.toString()).toBe("翌日");
  });
  it("keeps changed, ambiguous and out-of-section quotes unresolved", () => {
    for (const html of [
      "<h1>設定</h1><p>反映は即時です。</p>",
      "<h1>設定</h1><p>反映は翌日からです。</p><p>反映は翌日からです。</p>",
      "<h1>別件</h1><p>反映は翌日からです。</p>",
      "<h1>設定</h1><p>以前は反映は翌日からです。</p>",
    ]) {
      expect(locate(page(html).index, anchor, "new")).toBeNull();
    }
  });
  it("keeps an originally ambiguous quote pending when only the other copy survives", () => {
    const { main, index } = page("<p>要確認。</p><p>要確認。</p>");
    const range = document.createRange();
    range.selectNodeContents(main.querySelector("p")!);
    const duplicate = index.capture(range, "old")!;
    expect(locate(index, duplicate, "old")).toBe(0);
    expect(locate(page("<p>確認済み。</p><p>要確認。</p>").index, duplicate, "new")).toBeNull();
  });
  it("follows a quote within its original heading path, including after a peer section moves", () => {
    const section = (parent: string, body: string) => `<h1>${parent}</h1><h3>設定</h3>${body}`;
    const quote = "<p>反映は翌日です。</p>";
    const changed = "<p>反映は今週です。</p>";
    const other = section("検証", "<p>反映は即時です。</p>");
    const { main, index } = page(section("本番", quote) + other);
    const range = document.createRange();
    range.selectNodeContents(main.querySelector("p")!);
    const note = index.capture(range, "original")!;
    const swapped = page(section("本番", changed) + section("検証", quote));
    expect(locate(swapped.index, note, "updated")).toBeNull();
    const inserted = page(section("検証", quote) + section("本番", "<p>追記</p>" + quote));
    expect(locate(inserted.index, note, "updated")).toBe(
      inserted.index.text.lastIndexOf(note.quote)
    );
    const repeated = page(section("本番", changed) + section("本番", quote));
    expect(locate(repeated.index, note, "updated")).toBeNull();
    const repeatedParent = page(section("本番", quote) + "<h1>本番</h1><h2>確認</h2><p>別件</p>");
    expect(locate(repeatedParent.index, note, "updated")).toBeNull();
    const firstQuote = document.createRange();
    firstQuote.selectNodeContents(repeatedParent.main.querySelector("p")!);
    expect(repeatedParent.index.capture(firstQuote, "original")?.unique).toBe(false);
    const legacy = { ...note, sectionKey: undefined };
    expect(locate(index, legacy, "original")).toBe(note.start);
    expect(locate(swapped.index, legacy, "updated")).toBeNull();
  });
  it("upgrades exact legacy positions and exports only indexed heading text", () => {
    const heading =
      "<h1>本番<span hidden>非公開</span></h1><h2>設<em>定</em><button>操作用</button></h2>";
    const { main, index } = page(heading + "<p>旧引用</p>");
    const range = document.createRange();
    range.selectNodeContents(main.querySelector("p")!);
    const captured = index.capture(range, "a".repeat(64))!;
    const legacy = {
      ...captured,
      id: "abbe4ab0-62e9-4784-98ee-662378ba38e0",
      heading: "設定操作用",
      sectionKey: undefined,
      memo: "確認する",
      color: "blue" as const,
      created: "2026-01-01T00:00:00.000Z",
    };
    const upgraded = upgradeLegacyNote(index, legacy, legacy.revision);
    expect(upgraded).toEqual({ ...legacy, heading: "設定", sectionKey: captured.sectionKey });
    const exported = serializeExport([upgraded]);
    expect(exported).not.toMatch(/非公開|操作用/);
    const revised = page(heading + "<p>追記</p><p>旧引用</p>");
    expect(locate(revised.index, parseExport(exported)[0], "updated")).toBe(
      revised.index.text.indexOf("旧引用")
    );
    expect(upgradeLegacyNote(revised.index, legacy, "updated")).toBe(legacy);
  });
  it("keeps a quote pending when its lookup budget is exhausted", () => {
    expect(locate(original.index, anchor, "new", { characters: 0, candidates: 1 })).toBeNull();
  });
  it("keeps original quotes and memos across export and rejects unknown formats", () => {
    const note: Annotation = {
      ...anchor,
      id: "abbe4ab0-62e9-4784-98ee-662378ba38e0",
      created: "2026-01-01T00:00:00.000Z",
      memo: "確認する",
      color: "yellow",
    };
    expect(parseExport(serializeExport([note]))).toEqual([note]);
    expect(() => parseExport('{"schemaVersion":2,"annotations":[]}')).toThrow();
    expect(() =>
      parseExport(JSON.stringify({ schemaVersion: 1, annotations: [{ ...note, quote: "" }] }))
    ).toThrow();
  });
});
