import { basename } from "$lib/utils";

export interface RecentEntry {
  path: string;
  title: string;
}

const MAX_RECENT = 10;

function toEntry(path: string): RecentEntry {
  return { path, title: basename(path) };
}

function pushRecent(list: RecentEntry[], path: string): RecentEntry[] {
  const filtered = list.filter((e) => e.path !== path);
  return [toEntry(path), ...filtered].slice(0, MAX_RECENT);
}

function readEntries(value: unknown): RecentEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: RecentEntry[] = [];
  const paths = new Set<string>();
  for (const item of value.slice(0, MAX_RECENT)) {
    if (typeof item !== "object" || item === null) continue;
    const { path, title } = item as Partial<RecentEntry>;
    if (
      typeof path !== "string" ||
      !path.trim() ||
      path.includes("\0") ||
      paths.has(path) ||
      typeof title !== "string" ||
      !title.trim()
    )
      continue;
    entries.push({ path, title });
    paths.add(path);
  }
  return entries;
}

function createRecentStore() {
  let files = $state<RecentEntry[]>([]);
  let folders = $state<RecentEntry[]>([]);
  let archives = $state<RecentEntry[]>([]);

  return {
    get files() {
      return files;
    },
    get folders() {
      return folders;
    },
    get archives() {
      return archives;
    },
    addFile(path: string) {
      files = pushRecent(files, path);
    },
    addFolder(path: string) {
      folders = pushRecent(folders, path);
    },
    addArchive(path: string) {
      archives = pushRecent(archives, path);
    },
    removeFile(path: string) {
      files = files.filter((entry) => entry.path !== path);
    },
    removeFolder(path: string) {
      folders = folders.filter((entry) => entry.path !== path);
    },
    removeArchive(path: string) {
      archives = archives.filter((entry) => entry.path !== path);
    },
    setAll(data: { files?: unknown; folders?: unknown; archives?: unknown } | null) {
      files = readEntries(data?.files);
      folders = readEntries(data?.folders);
      archives = readEntries(data?.archives);
    },
  };
}

export const recentStore = createRecentStore();
