import { describe, expect, it } from "vitest";
import { readingMessages } from "$lib/i18n/reading";
import { describeSearch } from "./search-status";

const { ja, en } = readingMessages;
type Status = Parameters<typeof describeSearch>[0];
const row = { line: 69, before: "", match: "小さな入江", after: "" };
const empty: Status = {
  error: null,
  sourceError: null,
  matchCount: 0,
  currentIndex: -1,
  truncated: false,
  fragmentLimited: false,
  results: [],
  resultsTruncated: false,
  selectedResultIndex: -1,
};
const report = (values: Partial<Status>, initial = true, labels = ja.search) =>
  describeSearch({ ...empty, ...values }, labels, initial);

describe("ページ内検索の通知", () => {
  it("本文と原文を区別し、行と最寄りの一致を一つの通知にまとめる", () => {
    expect(report({}).message).toBe("一致する箇所はありません");
    expect(report({ results: [row] }).message).toBe("本文に一致なし。原文に1件あります");
    expect(
      report({ matchCount: 2, currentIndex: 1, selectedResultIndex: 0, results: [row] }, false)
        .message
    ).toBe("原文の69ぎょうめ。本文は2件のうち、2件目");
    expect(report({ matchCount: 2, currentIndex: 1 }, false, en.search).message).toBe(
      "Match 2 of 2"
    );
    expect(report({ results: [row] }, true, en.search).message).toBe(
      "No matches in the document. 1 match in the source"
    );
  });
  it("本文・一覧・断片の上限を混同しない", () => {
    expect(
      report({ matchCount: 500, currentIndex: 0, truncated: true, resultsTruncated: true }).message
    ).toBe("500件以上の一致があります。1件目");
    const list = { matchCount: 1, currentIndex: 0, resultsTruncated: true };
    expect(report(list).message).toBe("1件のうち、1件目。先頭500件まで表示しています");
    expect(report(list, false).message).toBe("1件のうち、1件目");
    const fragments = { fragmentLimited: true, truncated: true };
    expect(report(fragments).message).toBe(ja.search.highlightLimited);
    expect(report({ ...fragments, matchCount: 8, currentIndex: 0 }).message).toBe(
      "強調した8件のうち、1件目。" + ja.search.highlightLimited
    );
  });
  it.each([null, "failure"] as const)(
    "最初の通知前に原文の行を選んだときも上限は一度伝える（本文エラー %s）",
    (error) => {
      const value = {
        error,
        results: Array(500).fill(row),
        resultsTruncated: true,
        selectedResultIndex: 0,
      };
      expect(report(value).message).toContain("原文の69ぎょうめ");
      expect(report(value).message).toContain("原文に500件以上あります");
      expect(report(value, false).message).not.toContain("500件");
    }
  );

  it("一方が時間超過しても、使える側の移動は案内する", () => {
    const body = { matchCount: 2, currentIndex: 0, sourceError: "timeout" } as const;
    expect(report(body).message).toBe("本文は2件のうち、1件目。原文の検索が時間切れになりました");
    expect(report({ ...body, currentIndex: 1 }, false).message).toBe("本文は2件のうち、2件目");
    expect(report({ error: "timeout" }).message).toBe(
      "原文に一致なし。本文の検索が時間切れになりました"
    );
    expect(report({ error: "failure", sourceError: "timeout" }).message).toBe(
      "本文の検索を実行できませんでした。原文の検索が時間切れになりました"
    );
    expect(report({ error: "failure", results: [row] }).message).toBe(
      "原文に1件あります。本文の検索を実行できませんでした"
    );
    expect(
      report({ error: "failure", results: [row], selectedResultIndex: 0 }, false).message
    ).toBe("原文の69ぎょうめ");
  });
  it.each(["invalid", "timeout", "failure"] as const)("%s は専用の表示と説明を使う", (error) => {
    const result = report({ error, sourceError: error });
    expect(result.errorLabel).toBe(ja.search[error]);
    expect(result.message).toBe(ja.search.reason[error]);
  });
});
