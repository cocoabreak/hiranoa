import type { FileEntry } from "$lib/types";

export interface TreeRow {
  entry: FileEntry;
  parent: TreeRow | null;
  index: number;
  expanded: boolean;
  loading: boolean;
  children: TreeRow[];
}

// キー移動の順序と、読み上げる兄弟の件数・位置を同じ表示対象から求める。
export function visibleTree(
  entries: FileEntry[],
  expanded: ReadonlySet<string>,
  loading: ReadonlyMap<string, symbol>,
  showHidden: boolean
) {
  const order: TreeRow[] = [];
  const byPath = new Map<string, TreeRow>();
  function level(items: FileEntry[], parent: TreeRow | null): TreeRow[] {
    const rows: TreeRow[] = [];
    for (const entry of items) {
      if (entry.isHidden && !showHidden) continue;
      const open = entry.isDir && expanded.has(entry.path);
      const row: TreeRow = {
        entry,
        parent,
        index: order.length,
        expanded: open,
        loading: open && loading.has(entry.path),
        children: [],
      };
      rows.push(row);
      order.push(row);
      byPath.set(entry.path, row);
      if (open && !row.loading && entry.children) row.children = level(entry.children, row);
    }
    return rows;
  }
  const roots = level(entries, null);
  return { roots, order, byPath };
}

type Tree = ReturnType<typeof visibleTree>;

export function restoreRow(
  tree: Tree,
  previous: Tree | undefined,
  path: string | null
): TreeRow | undefined {
  if (path === null) return tree.roots[0];
  const current = tree.byPath.get(path);
  if (current) return current;

  // 削除・非表示の前の並びを参照する。親ごと消えた場合はその親の兄弟を探す。
  if (previous) {
    let row: TreeRow | null | undefined = previous.byPath.get(path);
    while (row) {
      const siblings: TreeRow[] = row.parent?.children ?? previous.roots;
      const at = siblings.indexOf(row);
      for (const step of [1, -1]) {
        for (let i = at + step; i >= 0 && i < siblings.length; i += step) {
          const neighbor = tree.byPath.get(siblings[i].entry.path);
          if (neighbor) return neighbor;
        }
      }
      row = row.parent;
      if (row) {
        const parent = tree.byPath.get(row.entry.path);
        if (parent) return parent;
      }
    }
  }
  return tree.roots[0];
}
