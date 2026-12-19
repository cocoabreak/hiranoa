import { SvelteMap } from "svelte/reactivity";
import type { SafeOutlineHeading } from "$lib/types";

export interface FileContent {
  raw: string;
  safeOutline: SafeOutlineHeading[];
  safeOutlineTruncated: boolean;
}

function createContentStore() {
  let cache = $state<Map<string, FileContent>>(new Map());
  const revisions = new SvelteMap<string, number>();
  let version = 0;

  return {
    get(path: string): FileContent | undefined {
      return cache.get(path);
    },
    revision(path: string) {
      return revisions.get(path) ?? 0;
    },
    set(path: string, content: FileContent) {
      if (cache.get(path)?.raw !== content.raw) revisions.set(path, ++version);
      cache = new Map(cache).set(path, content);
    },
    delete(path: string) {
      const next = new Map(cache);
      next.delete(path);
      revisions.delete(path);
      cache = next;
    },
  };
}

export const contentStore = createContentStore();
