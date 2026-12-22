import type { FileContent } from "./stores/content.svelte";

export async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

// 同じ内容オブジェクトを使う注釈・左右のペイン間で共有し、タブを閉じても原文を保持しない。
const revisions = new WeakMap<FileContent, Promise<string>>();

export function documentDigest(content: FileContent) {
  let pending = revisions.get(content);
  if (!pending) {
    pending = digest(content.raw);
    revisions.set(content, pending);
  }
  return pending;
}
