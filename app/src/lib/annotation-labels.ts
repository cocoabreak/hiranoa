import type { Annotation } from "./annotations";

type Entry = Pick<Annotation, "id" | "quote" | "heading" | "before" | "after">;
const graphemes = new Intl.Segmenter();
const sideLength = 4;
const excerptLength = sideLength * 2;

function characters(text: string) {
  // 保存時の長さ制限で端に残ったサロゲートや、表示の向きを変える制御文字を除く。
  const clean = text
    .replace(/[\p{Cs}\p{Bidi_Control}\u200b]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .normalize();
  return Array.from(graphemes.segment(clean), (part) => part.segment);
}

function candidates(note: Entry) {
  const heading = characters(note.heading);
  const title =
    heading.length > excerptLength + 1
      ? heading.slice(0, sideLength).join("") + "…" + heading.slice(-sideLength).join("")
      : heading.join("");
  const before = characters(note.before).slice(-excerptLength).join("").trimStart();
  const after = characters(note.after).slice(0, excerptLength).join("").trimEnd();
  return [title, before + "…", "…" + after].filter((text) =>
    /[\p{L}\p{N}\p{S}]/u.test(comparisonKey(text))
  );
}

// 不可視文字だけの違いを手掛かりにしない。絵文字の結合などは表示時に保つ。
function comparisonKey(label: string) {
  return label
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .normalize();
}

/** 既存の一覧順で同じ引用を区別する。位置の照合には使わない。 */
export function annotationLocations(
  ordered: readonly Entry[],
  resolved: (id: string) => boolean,
  ordinal: (position: number, total: number) => string
) {
  const groups = new Map<string, Entry[]>();
  for (const note of ordered) {
    const group = groups.get(note.quote);
    if (group) group.push(note);
    else groups.set(note.quote, [note]);
  }
  const locations = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // 省略した見出しと抜粋、本文に書かれた「同じ引用の2/3」などの衝突も避ける。
    const counts = new Map<string, number>();
    const rows = group.map((note, i) => {
      const fallback = ordinal(i + 1, group.length);
      const choices = resolved(note.id) ? candidates(note) : [];
      for (const key of new Set([...choices, fallback].map(comparisonKey))) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return { id: note.id, choices, fallback };
    });
    for (const { id, choices, fallback } of rows) {
      locations.set(
        id,
        choices.find((label) => counts.get(comparisonKey(label)) === 1) ?? fallback
      );
    }
  }
  return locations;
}
