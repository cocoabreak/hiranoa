import { describe, expect, it } from "vitest";
import { splitSafeSource, splitSourceAtHeadings } from "./source-segments";

describe("splitSourceAtHeadings", () => {
  it("UTF-16 offsetへ見出しアンカーを挿入して原文を保持する", () => {
    const source = "😀 intro\n# Heading\nbody";
    const offset = source.indexOf("# Heading");
    const segments = splitSourceAtHeadings(source, [
      { level: 1, text: "Heading", id: "safe-heading-0", utf16Offset: offset },
    ]);

    expect(segments.map((segment) => segment.text).join("")).toBe(source);
    expect(segments.find((segment) => segment.heading)?.text).toBe("# Heading");
    expect(segments.find((segment) => segment.heading)?.heading?.id).toBe("safe-heading-0");
  });

  it("絵文字、CRLF、複数行見出し、ファイル末尾の見出しで一文字も増減しない", () => {
    const source = "👓\r\nfirst\r\nsecond\r\n======\r\n\r\n# 最後";
    const segments = splitSourceAtHeadings(
      source,
      ["first", "# 最後"].map((text, i) => ({
        level: 1,
        id: String(i),
        text,
        utf16Offset: source.indexOf(text),
      }))
    );
    expect(segments.filter((s) => s.heading).map((s) => s.text)).toEqual(["first", "# 最後"]);
    expect(segments.map((s) => s.text).join("")).toBe(source);
  });

  it("セーフモードで長い行や CRLF を分断せず、区切り直後の見出しを正しく指す", () => {
    const line = "🌿".repeat(10000) + "\r\n";
    const text = "## 渡り鳥";
    const raw = line + text + "\r\n" + line + text;
    const blocks = splitSafeSource(
      raw,
      [raw.indexOf(text), raw.lastIndexOf(text)].map((utf16Offset, i) => ({
        level: 2,
        text: "渡り鳥",
        id: String(i),
        utf16Offset,
      }))
    );
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks[0]).toEqual([{ text: line }]);
    expect(
      blocks
        .flat()
        .map((s) => s.text)
        .join("")
    ).toBe(raw);
    expect(
      blocks
        .flat()
        .filter((s) => s.heading)
        .map((s) => [s.heading?.id, s.text])
    ).toEqual([
      ["0", text],
      ["1", text],
    ]);
  });

  it("範囲外または逆順のoffsetを安全にクランプする", () => {
    const segments = splitSourceAtHeadings("abc", [
      { level: 1, text: "A", id: "a", utf16Offset: 99 },
      { level: 2, text: "B", id: "b", utf16Offset: -1 },
    ]);

    expect(segments.map((segment) => segment.text).join("")).toBe("abc");
    expect(segments.filter((segment) => segment.heading)).toHaveLength(2);
  });
});
