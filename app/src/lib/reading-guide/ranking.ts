/** 入力は一覧から得た識別子と手掛かりだけ。文書の読み取りや表示は呼び出し側で行う。 */
const MAX_SUGGESTIONS = 3;
const README = /^readme(?:[._-]([a-z]{2,3})(?:[-_][a-z]{2,4})?)?$/i;
const INDEX = /^(index|contents|目次)$/i;
const INTRO =
  /^(?:はじめに|初めに|入門|使い始める|クイックスタート|概要|導入手順|getting[ _-]?started\b|quick[ _-]?start\b|start[ _-]?here\b|introduction\b|overview\b)/i;

export function isIntroduction(text: string): boolean {
  return INTRO.test(text.trim());
}

export interface GuideFile {
  id: string;
  path: string;
  depth: number;
  kind: "readme" | "index" | "intro" | "other";
  language?: string;
}

export function describeFile(id: string, path: string): GuideFile {
  const parts = path.split("/");
  const name = parts.pop()!.replace(/\.(md|markdown)$/i, "");
  const readme = name.match(README);
  const kind = readme
    ? "readme"
    : INDEX.test(name)
      ? "index"
      : isIntroduction(name)
        ? "intro"
        : "other";
  return { id, path, depth: parts.length, kind, language: readme?.[1]?.toLowerCase() };
}

export interface GuideEvidence extends GuideFile {
  introTitle: boolean;
  introHeading: boolean;
  links: Set<string>;
  introLinks: Set<string>;
}

function readmeGroup(file: GuideFile): string {
  return file.path.slice(0, file.path.lastIndexOf("/") + 1);
}

function languageOrder(file: GuideFile, locale: string): number {
  return file.language === locale ? 0 : file.language ? 2 : 1;
}

/** 深い個別資料の README よりも上位の目次・入門を先に調べる。 */
export function probeOrder(files: GuideFile[], locale: string): GuideFile[] {
  const kindOrder = { readme: 0, index: 1, intro: 2, other: 3 };
  const ordered = files
    .slice()
    .sort(
      (a, b) =>
        Number(a.kind === "other") - Number(b.kind === "other") ||
        a.depth - b.depth ||
        kindOrder[a.kind] - kindOrder[b.kind] ||
        languageOrder(a, locale) - languageOrder(b, locale) ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    );
  return ordered;
}

function references(documents: GuideEvidence[]) {
  const readme = new Set<string>();
  const introduction = new Set<string>();
  for (const doc of documents) {
    if (doc.kind === "readme") for (const id of doc.links) readme.add(id);
    for (const id of doc.introLinks) introduction.add(id);
  }
  return { readme, introduction };
}

/** 導入節や README のリンク先も調べる。同じ階層の翻訳は先の版が読めない場合に限る。 */
export function nextProbeIndex(pending: GuideFile[], documents: GuideEvidence[]): number {
  const seen = new Set(documents.filter((doc) => doc.kind === "readme").map(readmeGroup));
  const refs = references(documents);
  let next = -1;
  let best = Infinity;
  for (const [index, file] of pending.entries()) {
    if (file.kind === "readme") {
      const group = readmeGroup(file);
      if (seen.has(group)) continue;
      // 未調査の同一グループでも、別言語への直接リンクより表示言語を優先する。
      seen.add(group);
    }
    const intro = refs.introduction.has(file.id);
    const linked = refs.readme.has(file.id);
    if (intro && file.kind !== "other") return index;
    let priority;
    if (linked && file.kind === "index") priority = 1;
    else if (intro) priority = 2;
    else if (file.kind !== "other") priority = 3;
    else if (linked) priority = 4;
    else priority = 5;
    if (priority < best) {
      best = priority;
      next = index;
    }
  }
  return next;
}

function reasonFor(doc: GuideEvidence, refs: ReturnType<typeof references>, primary?: GuideFile) {
  if (doc === primary) return doc.depth === 0 ? "rootReadme" : "readme";
  if (doc.links.size >= 2 && refs.readme.has(doc.id)) return "readmeIndex";
  if (refs.introduction.has(doc.id)) return "introLink";
  if (doc.links.size >= 2) return "index";
  if (doc.introTitle) return "title";
  if (doc.kind === "intro") return "name";
  if (doc.kind === "index") return "indexName";
  if (doc.introHeading) return "heading";
  return null;
}

export type GuideReason = NonNullable<ReturnType<typeof reasonFor>>;

export function suggest(documents: GuideEvidence[], locale: string) {
  const refs = references(documents);
  const primary = probeOrder(
    documents.filter((doc) => doc.kind === "readme"),
    locale
  )[0];
  const priority: Record<GuideReason, number> = {
    rootReadme: 0,
    readme: 1,
    readmeIndex: 2,
    introLink: 3,
    index: 4,
    title: 5,
    name: 6,
    indexName: 7,
    heading: 8,
  };
  const candidates = documents.flatMap<{ doc: GuideEvidence; reason: GuideReason }>((doc) => {
    const reason = reasonFor(doc, refs, primary);
    return reason ? [{ doc, reason }] : [];
  });
  candidates.sort(
    (a, b) =>
      priority[a.reason] - priority[b.reason] ||
      a.doc.depth - b.doc.depth ||
      languageOrder(a.doc, locale) - languageOrder(b.doc, locale)
  );
  return candidates.slice(0, MAX_SUGGESTIONS).map(({ doc, reason }) => ({ id: doc.id, reason }));
}
