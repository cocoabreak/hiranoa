import { invoke } from "@tauri-apps/api/core";
import type { DocumentRef, DocumentSourceInfo, FileEntry } from "$lib/types";
import { normalizePath } from "$lib/utils";

interface RememberedDocument {
  document: DocumentRef;
  source: DocumentSourceInfo;
}

const rememberedDocuments = new Map<string, RememberedDocument>();

export function documentKey(document: DocumentRef): string {
  return `${document.sourceId}:${encodeURIComponent(document.path)}`;
}

export function rootDocument(source: DocumentSourceInfo): DocumentRef {
  return { sourceId: source.id, path: "" };
}

export function displayDocumentPath(source: DocumentSourceInfo, document: DocumentRef): string {
  if (source.kind === "native") {
    return document.path
      ? `${normalizePath(source.nativePath)}/${document.path}`
      : source.nativePath;
  }
  return document.path ? `${source.nativePath} / ${document.path}` : source.nativePath;
}

export function nativeDocumentPath(
  source: DocumentSourceInfo,
  document: DocumentRef
): string | null {
  if (source.kind !== "native") return null;
  return document.path
    ? `${normalizePath(source.nativePath).replace(/\/$/, "")}/${document.path}`
    : normalizePath(source.nativePath);
}

export function nativeComparisonPath(path: string): string {
  const normalized = normalizePath(path);
  if (normalized.startsWith("//")) {
    // Keep the path within the share case-sensitive to match the Rust preflight.
    return normalized.replace(/^\/\/[^/]+\/[^/]+/, (share) =>
      share.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    );
  }
  return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function nativePathsEqual(left: string, right: string): boolean {
  return nativeComparisonPath(left) === nativeComparisonPath(right);
}

/** 同じネイティブファイルを異なるSource IDから開いた場合も一意に比較するためのキー。 */
export function nativeDocumentIdentity(
  source: DocumentSourceInfo,
  document: DocumentRef
): string | null {
  const path = nativeDocumentPath(source, document);
  return path === null ? null : nativeComparisonPath(path);
}

export function isSameNativeDocument(
  leftSource: DocumentSourceInfo,
  leftDocument: DocumentRef,
  rightSource: DocumentSourceInfo,
  rightDocument: DocumentRef
): boolean {
  const left = nativeDocumentIdentity(leftSource, leftDocument);
  return left !== null && left === nativeDocumentIdentity(rightSource, rightDocument);
}

export function nativePathToDocument(source: DocumentSourceInfo, path: string): DocumentRef | null {
  if (source.kind !== "native") return null;
  const root = normalizePath(source.nativePath).replace(/\/$/, "");
  const normalized = normalizePath(path);
  const comparableRoot = nativeComparisonPath(root);
  const comparablePath = nativeComparisonPath(normalized);
  if (comparablePath === comparableRoot) return { sourceId: source.id, path: "" };
  if (!comparablePath.startsWith(`${comparableRoot}/`)) return null;
  return { sourceId: source.id, path: normalized.slice(root.length + 1) };
}

export function rememberDocument(document: DocumentRef, source: DocumentSourceInfo): void {
  rememberedDocuments.set(documentKey(document), { document, source });
}

export function getRememberedDocument(key: string): RememberedDocument | undefined {
  return rememberedDocuments.get(key);
}

export function resolveDocumentPath(base: DocumentRef, target: string): DocumentRef | null {
  const normalizedTarget = normalizePath(target);
  if (
    normalizedTarget.startsWith("/") ||
    /^[A-Za-z]:\//.test(normalizedTarget) ||
    normalizedTarget.startsWith("//")
  ) {
    return null;
  }
  const parts = [...base.path.split("/").slice(0, -1), ...normalizedTarget.split("/")];
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return { sourceId: base.sourceId, path: resolved.join("/") };
}

function decodeMarkdownPath(target: string): string | null {
  try {
    return decodeURIComponent(target);
  } catch {
    return null;
  }
}

/** ソース外の相対リンクも現在のネイティブパスを基準に解決する。 */
export function resolveLocalPath(currentFilePath: string, href: string): string {
  const current = normalizePath(currentFilePath);
  const decoded = normalizePath(decodeMarkdownPath(href) ?? href);
  const normalized =
    decoded.startsWith("//") || current.startsWith("//") ? decoded : normalizePath(href);
  if (normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) return normalized;

  const directory = current.split("/").slice(0, -1);
  // UNCのサーバー・共有名は相対パスの .. で取り除かない。
  const share = current.startsWith("//") ? directory.splice(0, 4).join("/") : "";
  const resolved: string[] = [];
  for (const part of [...directory, ...normalized.split("/")]) {
    if (part === "..") {
      resolved.pop();
    } else if (part !== "." && part !== "") {
      resolved.push(part);
    }
  }

  if (share) return `${share}/${resolved.join("/")}`;
  const first = resolved[0];
  if (first && /^[A-Za-z]:$/.test(first)) {
    return first + "/" + resolved.slice(1).join("/");
  }
  return "/" + resolved.join("/");
}

function resolveSourceRootPath(base: DocumentRef, target: string): DocumentRef | null {
  if (!target.startsWith("/") || target.startsWith("//")) return null;
  return resolveDocumentPath({ sourceId: base.sourceId, path: "" }, target.slice(1));
}

export interface SourceRelativeMarkdownTarget {
  document: DocumentRef;
  anchor: string | null;
}

/**
 * 受動処理向けにSource相対リンク候補を解決する。ファイル種別・directory indexはRustで判定する。
 * 絶対パスを扱う既存の明示クリック経路とは意図的に分離する。
 */
export function resolveSourceRelativeMarkdownTarget(
  base: DocumentRef,
  rawTarget: string
): SourceRelativeMarkdownTarget | null {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.includes("?")) return null;

  const hashIndex = trimmed.indexOf("#");
  const encodedTarget = (hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed).trim();
  const target = decodeMarkdownPath(encodedTarget);
  const rawAnchor = hashIndex >= 0 ? trimmed.slice(hashIndex + 1).trim() : "";
  if (
    !target ||
    target.includes("\0") ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) ||
    target.startsWith("//")
  ) {
    return null;
  }

  const document = target.startsWith("/")
    ? resolveSourceRootPath(base, target)
    : resolveDocumentPath(base, target);
  // 未存在のドット付きディレクトリーもRust側でmissingと判定できるよう末尾を保持する。
  if (document?.path && /[\\/]$/.test(target)) document.path += "/";
  return document ? { document, anchor: rawAnchor || null } : null;
}

export function resolveDocumentTarget(
  source: DocumentSourceInfo,
  base: DocumentRef,
  target: string
): DocumentRef | null {
  const decodedTarget = decodeMarkdownPath(target);
  if (decodedTarget === null) return null;
  const normalizedTarget = normalizePath(decodedTarget);
  if (normalizedTarget.startsWith("/") && !normalizedTarget.startsWith("//")) {
    return resolveSourceRootPath(base, normalizedTarget);
  }
  if (
    source.kind === "native" &&
    (/^[A-Za-z]:\//.test(normalizedTarget) || normalizedTarget.startsWith("//"))
  ) {
    const root = normalizePath(source.nativePath).replace(/\/$/, "");
    const comparableTarget = nativeComparisonPath(normalizedTarget);
    const comparableRoot = nativeComparisonPath(root);
    if (comparableTarget === comparableRoot) return { sourceId: source.id, path: "" };
    if (comparableTarget.startsWith(`${comparableRoot}/`)) {
      return { sourceId: source.id, path: normalizedTarget.slice(root.length + 1) };
    }
    return null;
  }
  return resolveDocumentPath(base, normalizedTarget);
}

export async function registerNativeSource(rootPath: string): Promise<DocumentSourceInfo> {
  return invoke("register_native_source", { rootPath });
}

export async function registerNativeDocument(
  path: string
): Promise<[DocumentSourceInfo, DocumentRef]> {
  return invoke("register_native_document_source", { path });
}

export async function registerZipSource(archivePath: string): Promise<DocumentSourceInfo> {
  return invoke("register_zip_source", { archivePath });
}

export async function listSourceEntries(
  document: DocumentRef,
  respectGitignore: boolean
): Promise<FileEntry[]> {
  return invoke("list_source_entries", { document, respectGitignore });
}

interface MarkdownListing {
  documents: DocumentRef[];
  entryLimit: number | null;
  incomplete: boolean;
}

export async function listSourceMarkdownDocuments(
  sourceId: string,
  showHiddenFiles: boolean,
  respectGitignore: boolean,
  readingGuide = false
): Promise<MarkdownListing> {
  const args = { sourceId, showHiddenFiles, respectGitignore };
  if (readingGuide) {
    return invoke("list_source_markdown_documents", { ...args, readingGuide: true });
  }
  const documents = await invoke<DocumentRef[]>("list_source_markdown_documents", args);
  return { documents, entryLimit: null, incomplete: false };
}
