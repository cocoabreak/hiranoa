export interface SearchResultItem {
  line: number;
  before: string;
  match: string;
  after: string;
  /** Index into this pane's logical matches, independent of the number of DOM fragments. */
  markIndex?: number;
  /** A rendered phrase split by inline Markdown cannot consume a source-only occurrence. */
  crossesMarkup?: true;
}

const CONTEXT_CHARS = 80;

export function searchSnippet(
  text: string,
  line: number,
  start: number,
  length: number
): SearchResultItem {
  const from = Math.max(0, start - CONTEXT_CHARS);
  const end = start + length;
  const to = Math.min(text.length, end + CONTEXT_CHARS);
  return {
    line,
    before: `${from > 0 ? "…" : ""}${text.slice(from, start)}`,
    match: text.slice(start, end),
    after: `${text.slice(end, to)}${to < text.length ? "…" : ""}`,
  };
}

interface TextRun {
  text: string;
  nodes: Text[];
  line: number;
}

// Inline markup (including links and syntax highlighting) is transparent to a
// search. A paragraph break, a table cell or a non-text object is a boundary.
const blocks = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "CAPTION",
  "DD",
  "DETAILS",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TD",
  "TH",
  "TR",
  "UL",
]);
const boundaries = new Set([
  "BR",
  "HR",
  "IMG",
  "INPUT",
  "BUTTON",
  "STYLE",
  "SCRIPT",
  "TEMPLATE",
  "TEXTAREA",
  "SELECT",
  "VIDEO",
  "AUDIO",
  "CANVAS",
  "IFRAME",
  "OBJECT",
  "svg",
  "math",
]);

export function textRuns(root: HTMLElement, offset: number): TextRun[] {
  const runs: TextRun[] = [];
  let nodes: Text[] = [];
  let text = "";
  let firstLine = 0;
  function flush() {
    if (text.length) {
      runs.push({ text, nodes, line: firstLine });
      text = "";
      nodes = [];
    }
  }
  function visit(parent: Element, line: number): number {
    // Markdown の表は 1 行が 1 つの tr。描画時にセル間へ挿入された改行は原文にない。
    const tableRow = parent.tagName === "TR" && parent.hasAttribute("data-source-line");
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.TEXT_NODE) {
        const part = node as Text;
        if (!part.length || ((tableRow || (parent === root && !text)) && !part.data.trim()))
          continue;
        if (!nodes.length) firstLine = line;
        text += part.data;
        nodes.push(part);
        // markdown-it emits <br> followed by a newline for a hard break.
        // Count the newline once, including breaks nested inside emphasis.
        if (line) {
          for (let i = part.data.indexOf("\n"); i !== -1; i = part.data.indexOf("\n", i + 1))
            line++;
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        if (
          boundaries.has(el.tagName) ||
          el.hasAttribute("hidden") ||
          el.getAttribute("aria-hidden") === "true"
        ) {
          flush();
          continue;
        }
        const block = blocks.has(el.tagName);
        if (block) flush();
        const source = Number(el.getAttribute("data-source-line"));
        const childLine = visit(
          el,
          Number.isSafeInteger(source) && source > 0 ? source + offset : line
        );
        if (!block) line = childLine;
        if (block) flush();
      }
    }
    return line;
  }
  visit(root, 0);
  flush();
  return runs;
}
