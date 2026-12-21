import type { Locale } from "./index.svelte";
import type { SearchError } from "$lib/markdown/search-highlight";

// 文書ビューの操作と読み上げで使う文言は、共通の起動用辞書から分けて読み込む。
const ja = {
  focusDocument: "本文にフォーカスを移す",
  table: {
    heading: "横スクロール",
    left: "表を左へスクロール",
    right: "表を右へスクロール",
    controls: (number: number) => `表 ${number} の横スクロール`,
    region: (number: number) => `表 ${number}`,
  },
  search: {
    placeholder: "検索",
    regex: "正規表現",
    regexToggle: "正規表現モード切り替え",
    invalid: "無効",
    timeout: "時間超過",
    failure: "検索失敗",
    reason: {
      invalid: "正規表現が正しくありません",
      timeout: "検索の処理時間が上限を超えました",
      failure: "検索を実行できませんでした",
    },
    partialError: (body: boolean, reason: SearchError) => {
      const subject = body ? "本文" : "原文";
      if (reason === "timeout") return `${subject}の検索が時間切れになりました`;
      if (reason === "invalid") return `${subject}の検索で正規表現が正しくありません`;
      return `${subject}の検索を実行できませんでした`;
    },
    none: "一致する箇所はありません",
    position: (count: number, current: number, limited: boolean) =>
      limited
        ? `${count}件以上の一致があります。${current}件目`
        : `${count}件のうち、${current}件目`,
    inBody: (position: string) => `本文は${position}`,
    inSource: (count: number, limited: boolean) =>
      `原文に${count}件${limited ? "以上" : ""}あります`,
    sourceLine: (line: number) => `原文の${line}ぎょうめ`,
    noBody: "本文に一致なし",
    noSource: "原文に一致なし",
    highlighted: (count: number, current: number) => `強調した${count}件のうち、${current}件目`,
    sentences: (parts: string[]) => parts.filter(Boolean).join("。").replaceAll("。。", "。"),
    prev: "前候補",
    next: "次候補",
    closeBar: "検索バーを閉じる",
    toggleResults: "検索結果一覧を切り替え",
    results: "検索結果",
    line: (line: number) => `${line}行`,
    resultsLimited: "先頭500件まで表示しています",
    highlightLimited: "強調表示の上限に達しました。検索語を絞ってください。",
  },
  lightbox: {
    image: "画像を拡大表示",
    diagram: "図を拡大表示",
    dialogTitle: "画像の拡大表示",
    diagramTitle: "図の拡大表示",
    controls: "表示倍率と位置",
    zoomIn: "拡大",
    zoomOut: "縮小",
    fit: "全体表示",
    left: "左側を見る",
    up: "上側を見る",
    down: "下側を見る",
    right: "右側を見る",
    zoom: (value: number) => `表示倍率 ${value} パーセント`,
    fitted: "全体表示、100 パーセント",
  },
};
const en: typeof ja = {
  focusDocument: "Focus Document",
  table: {
    heading: "Horizontal scroll",
    left: "Scroll table left",
    right: "Scroll table right",
    controls: (number: number) => `Horizontal scrolling for table ${number}`,
    region: (number: number) => `Table ${number}`,
  },
  search: {
    placeholder: "Search",
    regex: "Regular expression",
    regexToggle: "Toggle regular expression mode",
    invalid: "Invalid",
    timeout: "Timeout",
    failure: "Failed",
    reason: {
      invalid: "Invalid regular expression",
      timeout: "The search timed out",
      failure: "Search failed",
    },
    partialError: (body: boolean, reason: SearchError) => {
      const subject = body ? "The document search" : "The source search";
      if (reason === "timeout") return `${subject} timed out`;
      if (reason === "invalid") return `${subject} has an invalid regular expression`;
      return `${subject} failed`;
    },
    none: "No matches found",
    position: (count: number, current: number, limited: boolean) =>
      limited ? `At least ${count} matches. Match ${current}` : `Match ${current} of ${count}`,
    inBody: (position: string) => `In the document, ${position}`,
    inSource: (count: number, limited: boolean) =>
      `${limited ? "At least " : ""}${count} ${count === 1 ? "match" : "matches"} in the source`,
    sourceLine: (line: number) => `Source line ${line}`,
    noBody: "No matches in the document",
    noSource: "No matches in the source",
    highlighted: (count: number, current: number) => `Highlighted match ${current} of ${count}`,
    sentences: (parts: string[]) => parts.filter(Boolean).join(". ").replaceAll(".. ", ". "),
    prev: "Previous match",
    next: "Next match",
    closeBar: "Close search bar",
    toggleResults: "Toggle search results",
    results: "Search results",
    line: (line: number) => `Line ${line}`,
    resultsLimited: "Showing the first 500 results",
    highlightLimited: "Highlight limit reached. Try a more specific search.",
  },
  lightbox: {
    image: "Enlarge image",
    diagram: "Enlarge diagram",
    dialogTitle: "Enlarged image",
    diagramTitle: "Enlarged diagram",
    controls: "Zoom and pan",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    fit: "Fit to view",
    left: "View left",
    up: "View up",
    down: "View down",
    right: "View right",
    zoom: (value: number) => `Zoom ${value} percent`,
    fitted: "Fit to view, 100 percent",
  },
};
export const readingMessages: Record<Locale, typeof ja> = { ja, en };
