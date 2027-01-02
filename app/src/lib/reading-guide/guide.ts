import MarkdownIt from "markdown-it";
import { resolveSourceRelativeMarkdownTarget } from "$lib/document-sources";
import { extractFrontmatter } from "$lib/markdown/frontmatter";
import { readSourceLinkPreview } from "$lib/stores/link-preview.svelte";
import type { DocumentRef } from "$lib/types";
import {
  describeFile,
  isIntroduction,
  probeOrder,
  nextProbeIndex,
  suggest,
  type GuideEvidence,
  type GuideFile,
} from "./ranking";

const MAX_PROBES = 12;
const MAX_CHARS = 8192;
const MAX_LINKS = 64;
// ブロック HTML とコードは手掛かりに含めない。トークンだけを読み、HTML は生成しない。
const parser = new MarkdownIt("commonmark");

/** 表示にだけ適用し、実際の検索・移動には元のパスを保持する。 */
export function guidePathLabel(path: string): string {
  return path
    .replace(
      /[\p{Bidi_Control}\p{Cc}\u200b\ufeff⟨␠]/gu,
      (ch) => "⟨U+" + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + "⟩"
    )
    .replace(/ {2,}|^ |(?<=\/) | (?=\/|$)/g, (spaces) => "␠".repeat(spaces.length));
}

function analyze(
  file: GuideFile,
  document: DocumentRef,
  byPath: Map<string, string>,
  rawPrefix: string,
  truncated: boolean
): GuideEvidence {
  let raw = rawPrefix.slice(0, MAX_CHARS);
  if (truncated || raw.length < rawPrefix.length) raw = raw.slice(0, raw.lastIndexOf("\n") + 1);
  const { data, content } = extractFrontmatter(raw);
  const evidence: GuideEvidence = {
    ...file,
    introTitle: typeof data?.title === "string" && isIntroduction(data.title),
    introHeading: false,
    links: new Set(),
    introLinks: new Set(),
  };
  const tokens = parser.parse(content, {});
  let introLevel = 0;
  let linkCount = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "inline" || !token.children) continue;
    const previous = tokens[index - 1];
    if (previous?.type === "heading_open") {
      const level = Number(previous.tag.slice(1));
      if (level <= introLevel) introLevel = 0;
      const heading = token.children.map((child) => child.content).join("");
      if (isIntroduction(heading)) {
        if (level === 1) evidence.introTitle = true;
        else evidence.introHeading = true;
        if (!introLevel) introLevel = level;
      }
    }
    for (const child of token.children) {
      if (child.type !== "link_open" || linkCount >= MAX_LINKS) continue;
      linkCount++;
      const href = child.attrGet("href");
      if (typeof href !== "string") continue;
      const path = resolveSourceRelativeMarkdownTarget(document, href)?.document.path;
      if (path === undefined) continue;
      const indexPath = path ? path.replace(/\/?$/, "/index.md") : "index.md";
      const id = byPath.get(path) ?? byPath.get(indexPath);
      if (!id || id === file.id) continue;
      evidence.links.add(id);
      if (introLevel) evidence.introLinks.add(id);
    }
  }
  return evidence;
}

export async function collectGuide(
  documents: Map<string, DocumentRef>,
  generation: number,
  locale: string,
  cancelled: () => boolean
) {
  const byPath = new Map<string, string>();
  const files = Array.from(documents, ([id, doc]) => {
    byPath.set(doc.path, id);
    return describeFile(id, doc.path);
  });
  const pending = probeOrder(files, locale);
  const evidence: GuideEvidence[] = [];
  let failed = 0;
  while (pending.length && evidence.length + failed < MAX_PROBES) {
    if (cancelled()) return;
    const index = nextProbeIndex(pending, evidence);
    if (index < 0) break;
    const [file] = pending.splice(index, 1);
    const document = documents.get(file.id)!;
    try {
      const response = await readSourceLinkPreview(document, document, { readingGuide: true });
      if (cancelled()) return;
      if (response.sourceGeneration !== generation) return;
      if (response.status !== "ready" || response.path !== document.path) {
        failed++;
        continue;
      }
      evidence.push(analyze(file, document, byPath, response.rawPrefix, response.truncated));
    } catch {
      failed++;
    }
  }
  return { suggestions: suggest(evidence, locale), examined: evidence.length, failed };
}
