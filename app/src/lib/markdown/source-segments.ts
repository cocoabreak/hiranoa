import type { SafeOutlineHeading } from "$lib/types";

export type SourceSegment = { text: string; heading?: SafeOutlineHeading };

/** UTF-16 オフセットの位置から見出しの先頭行だけを切り出す。改行も含めて原文を保持する。 */
export function splitSourceAtHeadings(
  source: string,
  outline: SafeOutlineHeading[]
): SourceSegment[] {
  const segments: SourceSegment[] = [];
  let cursor = 0;
  for (const [index, heading] of outline.entries()) {
    const offset = Math.max(cursor, Math.min(heading.utf16Offset, source.length));
    if (offset > cursor) segments.push({ text: source.slice(cursor, offset) });
    const next = Math.max(offset, outline[index + 1]?.utf16Offset ?? source.length);
    const section = source.slice(offset, next);
    const breakAt = section.search(/[\r\n]/);
    const text = breakAt < 0 ? section : section.slice(0, breakAt);
    segments.push({ text, heading });
    cursor = offset + text.length;
  }
  segments.push({ text: source.slice(cursor) });
  return segments;
}

// 1 つの pre に長大な文章を流し込むと、WebView2 で支援技術向けの
// 情報を更新するたびに表示が止まる。改行の直後で区切り、行は分断しない。
const SAFE_BLOCK_SIZE = 16_384;
export function splitSafeSource(source: string, outline: SafeOutlineHeading[]): SourceSegment[][] {
  const blocks: SourceSegment[][] = [];
  let headingIndex = 0;
  for (let start = 0; start < source.length;) {
    const newline = source.indexOf("\n", start + SAFE_BLOCK_SIZE);
    const end = newline < 0 ? source.length : newline + 1;
    const local: SafeOutlineHeading[] = [];
    while (headingIndex < outline.length && outline[headingIndex].utf16Offset < end) {
      const heading = outline[headingIndex++];
      local.push({ ...heading, utf16Offset: heading.utf16Offset - start });
    }
    blocks.push(splitSourceAtHeadings(source.slice(start, end), local));
    start = end;
  }
  return blocks;
}
