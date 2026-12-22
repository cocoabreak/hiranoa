import { describe, expect, it } from "vitest";
import { shortenName } from "./file-name";

const segments = new Intl.Segmenter();
const width = (name: string) => Array.from(segments.segment(name)).length;

describe("名前の中央省略", () => {
  it("収まる幅なら短縮しない", () => {
    expect(shortenName("README.md", 9, width)).toBeUndefined();
  });

  it.each(["１", "２"])("末尾の第%s班を残す", (n) => {
    expect(
      shortenName(`湖畔の観察記録と写真照合のための長いファイル名・第${n}班.md`, 13, width)
    ).toBe(`湖畔の観察記…第${n}班.md`);
  });

  it("複数のピリオドや拡張子直前の番号を残す", () => {
    expect(shortenName("notes.final.v1.2.md", 15, width)).toBe("notes.f…v1.2.md");
    expect(shortenName("document12.md", 7, width)).toBe("do…2.md");
    expect(shortenName("document12.md", 6, width)).toBe("d…2.md");
    expect(shortenName("notes.final.v1.2.markdown", 18, width)).toBe("notes.f…2.markdown");
    expect(shortenName("a.verylongfolder", 7, width)).toBe("a.v…der");
  });

  it("ゼロ幅文字が連続しても計測回数が文字数に比例して増えない", () => {
    let calls = 0;
    const value = shortenName("W".repeat(60) + "\u200b".repeat(1200) + "1.md", 193, (s) => {
      calls++;
      return s.replaceAll("\u200b", "").length * 8;
    });
    expect(value).toMatch(/….*1\.md$/);
    expect(calls).toBeLessThan(32);
  });

  it("異なる字幅を使い、絵文字と結合文字を分断しない", () => {
    const measure = (s: string) => width(s) + (s.includes("👨‍👩‍👧") ? 1 : 0);
    expect(shortenName("👨‍👩‍👧ABCD-観察と記録-か\u3099.md", 9, measure)).toBe("👨‍👩‍👧AB…か\u3099.md");
    expect(shortenName("file.md", 1, width)).toBe("…");
  });

  it("中央だけが違う場合も同じ幅で両端を残す", () => {
    for (const team of ["alpha", "bravo"]) {
      expect(shortenName(`notes-${team}-final.md`, 11, width)).toBe("notes…al.md");
    }
  });
});
