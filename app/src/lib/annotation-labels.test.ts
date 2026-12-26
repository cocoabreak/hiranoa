import { describe, expect, it } from "vitest";
import { annotationLocations } from "./annotation-labels";
import { ja } from "./i18n/ja";
import { en } from "./i18n/en";

const note = (id: string, heading = "", before = "", after = "") => ({
  id,
  quote: "舟を確認。",
  heading,
  before,
  after,
});
const labels = (notes: ReturnType<typeof note>[]) =>
  annotationLocations(notes, () => true, ja.annotations.quotePosition);

describe("annotation locations in the current list", () => {
  it("only labels exact duplicate quotes, independently of memo and color", () => {
    const morning = { ...note("a", "朝"), color: "blue", memo: "出発" };
    const noon = { ...note("b", "昼"), color: "blue", memo: "" };
    const other = { ...note("c", "夕方"), quote: "舟を確認" };
    expect([...labels([morning, other, noon])]).toEqual([
      ["a", "朝"],
      ["b", "昼"],
    ]);
    expect(labels([morning, other]).size).toBe(0);
  });

  it("uses the nearest distinct context when headings repeat or are missing", () => {
    expect([
      ...labels([
        note("a", "記録", "北の桟橋で、"),
        note("b", "記録", "南の桟橋で、"),
        note("c", "", "。", "出発する。"),
        note("d", "", "。", "帰港する。"),
      ]).values(),
    ]).toEqual(["北の桟橋で、…", "南の桟橋で、…", "…出発する。", "…帰港する。"]);
  });

  it("uses list order within each quote after shortening and whitespace normalization", () => {
    const rows = [
      note("b", "湖畔の写真と観察の記録", "北側の広い船着き場で"),
      { ...note("other"), quote: "波を確認。" },
      note("a", "湖畔の写真や観察の記録", "南側の広い船着き場で"),
      note("c", " 夜\n の記録 "),
      note("d", "夜 の記録"),
      note("e", "朝"),
    ];
    expect([...labels(rows).values()]).toEqual([
      "同じ引用の1/5",
      "同じ引用の2/5",
      "同じ引用の3/5",
      "同じ引用の4/5",
      "朝",
    ]);
  });

  it("ignores whitespace exposed at either end by clipping a word boundary", () => {
    const rows = [
      note("a", "", "The captain ", " arrived early"),
      note("b", "", "captain ", " arrived"),
    ];
    expect([...labels(rows).values()]).toEqual(["同じ引用の1/2", "同じ引用の2/2"]);
  });

  it("compares both headings and fallback labels without invisible joiners", () => {
    const positions = ["同じ引用の1/2", "同じ引用の2/2"];
    expect([...labels([note("a", "朝"), note("b", "朝\u2060")]).values()]).toEqual(positions);
    const rows = [note("a", "同じ引用の2/2\u2060"), note("b", "以前の見出し")];
    expect([
      ...annotationLocations(rows, (id) => id === "a", ja.annotations.quotePosition).values(),
    ]).toEqual(positions);
  });

  it("skips headings and excerpts that contain only invisible letters", () => {
    const rows = [note("a", "\u3164", "岸辺で"), note("b", "", "\u3164")];
    expect([...labels(rows).values()]).toEqual(["岸辺で…", "同じ引用の2/2"]);
  });

  it("does not trust old locations or let literal text impersonate another row's number", () => {
    const rows = [note("a", "同じ引用の2/2"), note("b", "古い見出し", "以前の文")];
    const resolved = (id: string) => id === "a";
    expect([...annotationLocations(rows, resolved, ja.annotations.quotePosition).values()]).toEqual(
      ["同じ引用の1/2", "同じ引用の2/2"]
    );
    expect(annotationLocations(rows, resolved, en.annotations.quotePosition).get("b")).toBe(
      "Same quote 2 of 2"
    );
  });

  it("avoids collisions between headings and excerpts and preserves graphemes", () => {
    const rows = [
      note("a", "朝…"),
      note("b", "", "朝", "港へ"),
      note("c", "👨‍👩‍👧と見た桟橋からの夕焼け"),
      note("d", "", "\udc00\u202e港"),
    ];
    expect([...labels(rows).values()]).toEqual([
      "同じ引用の1/4",
      "…港へ",
      "👨‍👩‍👧と見た…の夕焼け",
      "港…",
    ]);
  });
});
