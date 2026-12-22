// セッションには本文断片や節の ID を持つ ReadingPosition 自体を保存しない。
export interface SessionAnchor {
  digest: string;
  block: number;
  tag: string;
  line?: number;
  blockY: number;
  y: number;
  offset?: number;
  ratio?: number;
  end?: true;
}

const fields = ["digest", "block", "tag", "line", "blockY", "y", "offset", "ratio", "end"];
const unsigned = (n: number) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const distance = (n: number) => Number.isFinite(n) && Math.abs(n) <= 0xffffffff;

export function sessionAnchor(value: unknown): SessionAnchor | undefined {
  if (!value || typeof value !== "object" || Object.keys(value).some((k) => !fields.includes(k)))
    return;
  const a = value as SessionAnchor;
  if (
    typeof a.digest !== "string" ||
    !/^[0-9a-f]{64}$/.test(a.digest) ||
    typeof a.tag !== "string" ||
    !/^(H[1-6]|P|LI|DT|DD|BLOCKQUOTE|PRE|TR|IMG|mermaid)$/.test(a.tag) ||
    !unsigned(a.block) ||
    !distance(a.y) ||
    !distance(a.blockY) ||
    (a.line !== undefined && (!unsigned(a.line) || !a.line)) ||
    (a.end !== undefined && a.end !== true)
  )
    return;
  const media = a.tag === "IMG" || a.tag === "mermaid";
  if (
    media !== (a.ratio !== undefined) ||
    (a.ratio !== undefined && (!Number.isFinite(a.ratio) || a.ratio < 0 || a.ratio > 1)) ||
    (a.offset !== undefined &&
      (!unsigned(a.offset) || media || a.tag === "TR" || a.tag.startsWith("H")))
  )
    return;
  return a;
}
