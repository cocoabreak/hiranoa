import type { Tab } from "$lib/types";
import { normalizePath } from "$lib/utils";

/** 同じペインで名前が重なるときだけ、区別に必要な末尾の階層を先に伝える。 */
export function tabLocations(
  tabs: readonly Tab[],
  describe: (hint: string, parent: string) => string
) {
  const groups = new Map<string, number[]>();
  const locations = tabs.map((tab, index) => {
    const path = tab.displayPath ?? tab.path;
    if (!path.endsWith(tab.title)) return path;
    const group = groups.get(tab.title) ?? [];
    group.push(index);
    groups.set(tab.title, group);
    return path.slice(0, -tab.title.length);
  });

  for (const indices of groups.values()) {
    if (indices.length < 2) continue;
    // ZIP の表示用区切り「 / 」も比較に含める。元の親パスは書き換えない。
    const parents = indices.map((index) =>
      normalizePath(locations[index])
        .split("/")
        .map((part) => part.trim())
        .filter(Boolean)
    );
    parents.forEach((parts, i) => {
      let depth = 1;
      for (const other of parents) {
        if (other === parts) continue;
        let shared = 0;
        while (shared < parts.length && parts.at(-shared - 1) === other.at(-shared - 1)) shared++;
        depth = Math.max(depth, shared + 1);
      }
      if (depth >= parts.length) return;
      const index = indices[i];
      locations[index] = describe(parts.slice(-depth).join("/"), locations[index]);
    });
  }
  return locations;
}
