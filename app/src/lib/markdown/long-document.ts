import MarkdownIt, { type MarkdownIt as Parser, type Token } from "markdown-it";
import DOMPurify from "dompurify";

export const LONG_DOCUMENT_LENGTH = 65_536;

// Only structural Markdown and escaped text are eligible. Never pass the
// result of a plugin renderer, raw HTML or a resource-bearing tag through
// this path. The ordinary renderer sanitizes the full document on fallback.
const tags = new Map<string, string>();
for (const [kind, tag] of Object.entries({
  paragraph: "p",
  blockquote: "blockquote",
  ordered_list: "ol",
  bullet_list: "ul",
  list_item: "li",
  table: "table",
  thead: "thead",
  tbody: "tbody",
  tr: "tr",
  th: "th",
  td: "td",
  strong: "strong",
  em: "em",
  s: "s",
  link: "a",
})) {
  tags.set(kind + "_open", tag);
  tags.set(kind + "_close", tag);
}
tags.set("hr", "hr");

function validTag(token: Token) {
  if (token.type === "heading_open" || token.type === "heading_close")
    return /^h[1-6]$/.test(token.tag);
  const expected = tags.get(token.type);
  return expected !== undefined && expected === token.tag;
}

function validAttributes(token: Token, md: Parser) {
  if (!token.attrs) return true;
  for (const [key, attr] of token.attrs) {
    const value = String(attr);
    if (key === "data-source-line" && /^[1-9][0-9]*$/.test(value)) continue;
    if (token.type === "ordered_list_open" && key === "start" && /^\d+$/.test(value)) continue;
    if (
      (token.type === "td_open" || token.type === "th_open") &&
      key === "style" &&
      /^text-align:(left|center|right)$/.test(value)
    )
      continue;
    if (token.type === "link_open") {
      if (key === "title") continue;
      if (
        key === "href" &&
        md.validateLink(value) &&
        DOMPurify.isValidAttribute("a", "href", value)
      )
        continue;
    }
    return false;
  }
  return true;
}

// The renderer for structural tags has no installed plugins. renderToken
// escapes attribute values and keeps markdown-it's tight-list whitespace.
let core: Parser | undefined;
export function renderSimpleDocument(tokens: Token[]): string | null {
  const md = (core ??= new MarkdownIt("zero"));
  function renderParts(parts: Token[], inline: boolean): string | null {
    let html = "";
    for (let i = 0; i < parts.length; i++) {
      const token = parts[i];
      if (!inline && token.type === "inline") {
        const inner = renderParts(token.children ?? [], true);
        if (inner === null) return null;
        html += inner;
      } else if (inline && (token.type === "text" || token.type === "emoji")) {
        html += md.utils.escapeHtml(token.content);
      } else if (inline && token.type === "code_inline") {
        html += "<code>" + md.utils.escapeHtml(token.content) + "</code>";
      } else if (inline && token.type === "softbreak") {
        html += "\n";
      } else if (inline && token.type === "hardbreak") {
        html += "<br>\n";
      } else {
        if (!validTag(token) || !validAttributes(token, md)) return null;
        html += md.renderer.renderToken(parts, i, md.options);
      }
    }
    return html;
  }
  return renderParts(tokens, false);
}
