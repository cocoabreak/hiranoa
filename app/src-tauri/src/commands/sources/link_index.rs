//! Bounded backlink index, generation-aware cache and link graph responses.
use super::documents::{collect_source_markdown_paths, read_source_text};
use super::links::{
    extract_document_links, resolve_markdown_link, DocumentLinkKind, LinkCandidates,
    MarkdownLinkResolution, MAX_BACKLINK_CANDIDATE_INSPECTIONS,
};
use super::paths::{is_markdown_virtual_path, normalize_virtual_path};
use super::{
    DocumentRef, SourceBackend, SourceRegistry, MAX_ARCHIVE_ENTRIES, MAX_SEARCH_TOTAL_BYTES,
    MAX_SEARCH_TOTAL_COMPRESSED_BYTES,
};
use crate::commands::{file::AllowedRoots, wiki};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::State;

const MAX_BACKLINK_REFERENCES: usize = 100_000;

const MAX_CACHED_BACKLINK_INDEXES: usize = 4;
const BACKLINK_INDEX_TTL: Duration = Duration::from_secs(30);
const MAX_LINK_EDGES_PER_DOCUMENT: usize = 2_000;
const MAX_LINK_INDEX_EDGES: usize = 25_000;
const MAX_LINK_STRINGS_PER_DOCUMENT: usize = 256 * 1024;
const MAX_LINK_INDEX_STRINGS: usize = 8 * 1024 * 1024;
const MAX_LINK_CONTEXT_ITEMS: usize = 500;
const MAX_LINK_CONTEXT_BYTES: usize = 1024 * 1024;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentLinkEdge {
    source: DocumentRef,
    target: Option<DocumentRef>,
    raw_target: Option<String>,
    anchor: Option<String>,
    kind: DocumentLinkKind,
    reference_count: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkContextSection {
    items: Vec<DocumentLinkEdge>,
    total: Option<usize>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct LinkContextResponse {
    outgoing: LinkContextSection,
    incoming: LinkContextSection,
    broken: LinkContextSection,
    truncated: bool,
}

impl LinkContextResponse {
    pub(crate) fn openable_documents(&self) -> HashSet<DocumentRef> {
        self.outgoing
            .items
            .iter()
            .filter_map(|edge| edge.target.clone())
            .chain(self.incoming.items.iter().map(|edge| edge.source.clone()))
            .collect()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct LinkCacheKey {
    source_id: String,
    generation: u64,
    show_hidden_files: bool,
    respect_gitignore: bool,
    include_wiki_links: bool,
}

#[derive(Clone)]
struct IndexedLinkEdge {
    source_path: String,
    target_path: Option<String>,
    raw_target: Option<String>,
    anchor: Option<String>,
    kind: DocumentLinkKind,
    reference_count: usize,
}

#[derive(Clone)]
struct CachedLinkIndex {
    created_at: Instant,
    edges: Vec<IndexedLinkEdge>,
    outgoing_by_source: HashMap<String, Vec<usize>>,
    incoming_by_target: HashMap<String, Vec<usize>>,
    broken_by_source: HashMap<String, Vec<usize>>,
    truncated: bool,
}

#[derive(Default)]
struct LinkIndexInner {
    indexes: HashMap<LinkCacheKey, CachedLinkIndex>,
    in_flight: HashSet<LinkCacheKey>,
}

#[derive(Clone, Default)]
pub struct LinkIndexState(Arc<Mutex<LinkIndexInner>>);

impl LinkIndexState {
    pub fn new() -> Self {
        Self::default()
    }

    fn cached_or_reserve(
        &self,
        key: &LinkCacheKey,
        force_refresh: bool,
    ) -> Result<Option<CachedLinkIndex>, String> {
        let now = Instant::now();
        let mut state = self
            .0
            .lock()
            .map_err(|_| "リンク索引のロックに失敗しました".to_string())?;
        state
            .indexes
            .retain(|_, index| now.duration_since(index.created_at) < BACKLINK_INDEX_TTL);
        if !force_refresh {
            if let Some(index) = state.indexes.get(key) {
                return Ok(Some(index.clone()));
            }
        }
        if !state.in_flight.is_empty() {
            return Err("リンク索引はすでに構築中です".to_string());
        }
        state.in_flight.insert(key.clone());
        Ok(None)
    }

    fn finish(
        &self,
        key: LinkCacheKey,
        result: Result<CachedLinkIndex, String>,
    ) -> Result<CachedLinkIndex, String> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| "リンク索引のロックに失敗しました".to_string())?;
        state.in_flight.remove(&key);
        let mut index = result?;
        if state.indexes.len() >= MAX_CACHED_BACKLINK_INDEXES && !state.indexes.contains_key(&key) {
            if let Some(oldest) = state
                .indexes
                .iter()
                .min_by_key(|(_, entry)| entry.created_at)
                .map(|(key, _)| key.clone())
            {
                state.indexes.remove(&oldest);
            }
        }
        index.created_at = Instant::now();
        state.indexes.insert(key, index.clone());
        Ok(index)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct AggregatedLinkKey {
    target_path: Option<String>,
    raw_target: Option<String>,
    anchor: Option<String>,
    kind: DocumentLinkKind,
}

fn build_link_index(
    backend: &SourceBackend,
    show_hidden_files: bool,
    respect_gitignore: bool,
    include_wiki_links: bool,
    roots: &AllowedRoots,
) -> Result<CachedLinkIndex, String> {
    let candidates =
        LinkCandidates::collect(backend, roots, respect_gitignore, MAX_ARCHIVE_ENTRIES)?;
    let paths = if show_hidden_files {
        candidates.paths
    } else {
        let mut visible = collect_source_markdown_paths(
            backend,
            false,
            respect_gitignore && backend.capabilities().respect_gitignore,
            roots,
        )?;
        visible.sort_by_key(|path| path.to_lowercase());
        visible
    };
    let mut edges = Vec::new();
    let mut outgoing_by_source = HashMap::<String, Vec<usize>>::new();
    let mut incoming_by_target = HashMap::<String, Vec<usize>>::new();
    let mut broken_by_source = HashMap::<String, Vec<usize>>::new();
    let mut total_bytes = 0usize;
    let mut total_compressed_bytes = 0u64;
    let mut total_references = 0usize;
    let mut total_string_bytes = 0usize;
    let mut inspections = 0usize;
    let mut truncated = candidates.truncated;
    let mut zip_archive = match backend {
        SourceBackend::Zip(source) => Some(source.lock_archive()?),
        SourceBackend::Native(_) => None,
    };

    'documents: for path in paths {
        if let SourceBackend::Zip(source) = backend {
            total_compressed_bytes =
                total_compressed_bytes.saturating_add(source.compressed_size(&path));
            if total_compressed_bytes > MAX_SEARCH_TOTAL_COMPRESSED_BYTES {
                truncated = true;
                break;
            }
        }
        let raw = match read_source_text(backend, &path, roots, zip_archive.as_deref_mut()) {
            Ok(raw) => raw,
            Err(_) => {
                truncated = true;
                continue;
            }
        };
        total_bytes = total_bytes.saturating_add(raw.len());
        if total_bytes > MAX_SEARCH_TOTAL_BYTES {
            truncated = true;
            break;
        }
        let remaining = MAX_BACKLINK_REFERENCES.saturating_sub(total_references);
        let (links, links_truncated) = extract_document_links(&raw, include_wiki_links, remaining);
        total_references = total_references.saturating_add(links.len());
        if links_truncated {
            truncated = true;
        }
        let current_dir = wiki::parent_components_lower(&path);
        let mut counts = HashMap::<AggregatedLinkKey, usize>::new();
        let mut document_string_bytes = 0usize;
        let mut stop_after_document = false;
        for link in links {
            let target_path = match link.kind {
                DocumentLinkKind::Wiki => match candidates.wiki.resolve_target(
                    &link.raw_target,
                    &current_dir,
                    &mut inspections,
                    MAX_BACKLINK_CANDIDATE_INSPECTIONS,
                ) {
                    Ok(resolved) => resolved,
                    Err(_) => {
                        truncated = true;
                        stop_after_document = true;
                        break;
                    }
                },
                DocumentLinkKind::Markdown => match resolve_markdown_link(
                    &path,
                    &link.raw_target,
                    backend,
                    &candidates.exact_paths,
                    &candidates.native_paths_lower,
                    roots,
                ) {
                    MarkdownLinkResolution::Resolved(resolved) => Some(resolved),
                    MarkdownLinkResolution::Missing => None,
                    MarkdownLinkResolution::Excluded => continue,
                },
            };
            if target_path.as_deref() == Some(path.as_str()) {
                continue;
            }
            let raw_target = target_path.is_none().then_some(link.raw_target);
            let string_bytes = raw_target.as_ref().map_or(0, String::len)
                + link.anchor.as_ref().map_or(0, String::len);
            if document_string_bytes.saturating_add(string_bytes) > MAX_LINK_STRINGS_PER_DOCUMENT
                || total_string_bytes.saturating_add(string_bytes) > MAX_LINK_INDEX_STRINGS
            {
                truncated = true;
                stop_after_document = true;
                break;
            }
            let key = AggregatedLinkKey {
                target_path,
                raw_target,
                anchor: link.anchor,
                kind: link.kind,
            };
            if !counts.contains_key(&key) {
                if counts.len() >= MAX_LINK_EDGES_PER_DOCUMENT
                    || edges.len().saturating_add(counts.len()) >= MAX_LINK_INDEX_EDGES
                {
                    truncated = true;
                    stop_after_document = true;
                    break;
                }
                document_string_bytes = document_string_bytes.saturating_add(string_bytes);
                total_string_bytes = total_string_bytes.saturating_add(string_bytes);
            }
            *counts.entry(key).or_default() += 1;
        }
        for (key, reference_count) in counts {
            let edge_id = edges.len();
            let target_path = key.target_path.clone();
            edges.push(IndexedLinkEdge {
                source_path: path.clone(),
                target_path: target_path.clone(),
                raw_target: key.raw_target,
                anchor: key.anchor,
                kind: key.kind,
                reference_count,
            });
            outgoing_by_source
                .entry(path.clone())
                .or_default()
                .push(edge_id);
            if let Some(target_path) = target_path {
                incoming_by_target
                    .entry(target_path)
                    .or_default()
                    .push(edge_id);
            } else {
                broken_by_source
                    .entry(path.clone())
                    .or_default()
                    .push(edge_id);
            }
        }
        if stop_after_document {
            break 'documents;
        }
        if total_references >= MAX_BACKLINK_REFERENCES {
            truncated = true;
            break;
        }
    }
    Ok(CachedLinkIndex {
        created_at: Instant::now(),
        edges,
        outgoing_by_source,
        incoming_by_target,
        broken_by_source,
        truncated,
    })
}

impl CachedLinkIndex {
    fn edge_for_response(&self, edge_id: usize, source_id: &str) -> DocumentLinkEdge {
        let edge = &self.edges[edge_id];
        DocumentLinkEdge {
            source: DocumentRef {
                source_id: source_id.to_string(),
                path: edge.source_path.clone(),
            },
            target: edge.target_path.as_ref().map(|path| DocumentRef {
                source_id: source_id.to_string(),
                path: path.clone(),
            }),
            raw_target: edge.raw_target.clone(),
            anchor: edge.anchor.clone(),
            kind: edge.kind,
            reference_count: edge.reference_count,
        }
    }

    fn response_edge_bytes(&self, edge_id: usize, source_id: &str) -> usize {
        let edge = &self.edges[edge_id];
        let source_id_bytes = source_id.len() * (1 + usize::from(edge.target_path.is_some()));
        let string_bytes = source_id_bytes
            + edge.source_path.len()
            + edge.target_path.as_ref().map_or(0, String::len)
            + edge.raw_target.as_ref().map_or(0, String::len)
            + edge.anchor.as_ref().map_or(0, String::len);
        // JSON escaping can expand a character to a six-byte \uXXXX sequence.
        string_bytes.saturating_mul(6).saturating_add(256)
    }

    fn section(
        &self,
        edge_ids: &[usize],
        source_id: &str,
        remaining_bytes: &mut usize,
    ) -> (LinkContextSection, bool) {
        let mut sorted_ids = edge_ids.to_vec();
        sorted_ids.sort_by(|left, right| {
            let left = &self.edges[*left];
            let right = &self.edges[*right];
            left.target_path
                .as_deref()
                .or(left.raw_target.as_deref())
                .unwrap_or_default()
                .cmp(
                    right
                        .target_path
                        .as_deref()
                        .or(right.raw_target.as_deref())
                        .unwrap_or_default(),
                )
        });
        let total = (!self.truncated).then_some(sorted_ids.len());
        let mut items = Vec::with_capacity(sorted_ids.len().min(MAX_LINK_CONTEXT_ITEMS));
        for edge_id in sorted_ids.into_iter().take(MAX_LINK_CONTEXT_ITEMS) {
            let edge_bytes = self.response_edge_bytes(edge_id, source_id);
            if edge_bytes > *remaining_bytes {
                break;
            }
            *remaining_bytes -= edge_bytes;
            items.push(self.edge_for_response(edge_id, source_id));
        }
        let omitted = items.len() < edge_ids.len();
        (LinkContextSection { items, total }, omitted)
    }
}

struct LinkIndexLoadOptions {
    show_hidden_files: bool,
    respect_gitignore: bool,
    include_wiki_links: bool,
    force_refresh: bool,
}

fn get_or_build_link_index(
    document: &DocumentRef,
    options: LinkIndexLoadOptions,
    roots: &AllowedRoots,
    registry: &SourceRegistry,
    indexes: &LinkIndexState,
) -> Result<(String, CachedLinkIndex), String> {
    let path = normalize_virtual_path(&document.path)?;
    if !is_markdown_virtual_path(&path) {
        return Err("Markdown文書を指定してください".to_string());
    }
    let (backend, generation) = registry.get_with_generation(&document.source_id)?;
    let respect_gitignore = options.respect_gitignore && backend.capabilities().respect_gitignore;
    let key = LinkCacheKey {
        source_id: document.source_id.clone(),
        generation,
        show_hidden_files: options.show_hidden_files,
        respect_gitignore,
        include_wiki_links: options.include_wiki_links,
    };
    let index = match indexes.cached_or_reserve(&key, options.force_refresh)? {
        Some(index) => index,
        None => indexes.finish(
            key,
            build_link_index(
                &backend,
                options.show_hidden_files,
                respect_gitignore,
                options.include_wiki_links,
                roots,
            ),
        )?,
    };
    Ok((path, index))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri injects three managed states beside request fields.
pub async fn get_source_link_context(
    document: DocumentRef,
    show_hidden_files: bool,
    respect_gitignore: bool,
    include_wiki_links: bool,
    force_refresh: bool,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
    indexes: State<'_, LinkIndexState>,
) -> Result<LinkContextResponse, String> {
    let roots = roots.inner().clone();
    let registry = registry.inner().clone();
    let indexes = indexes.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (path, index) = get_or_build_link_index(
            &document,
            LinkIndexLoadOptions {
                show_hidden_files,
                respect_gitignore,
                include_wiki_links,
                force_refresh,
            },
            &roots,
            &registry,
            &indexes,
        )?;
        let outgoing_ids = index
            .outgoing_by_source
            .get(&path)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let incoming_ids = index
            .incoming_by_target
            .get(&path)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let broken_ids = index
            .broken_by_source
            .get(&path)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut remaining_bytes = MAX_LINK_CONTEXT_BYTES;
        let (outgoing, outgoing_omitted) =
            index.section(outgoing_ids, &document.source_id, &mut remaining_bytes);
        let (incoming, incoming_omitted) =
            index.section(incoming_ids, &document.source_id, &mut remaining_bytes);
        let (broken, broken_omitted) =
            index.section(broken_ids, &document.source_id, &mut remaining_bytes);
        Ok(LinkContextResponse {
            outgoing,
            incoming,
            broken,
            truncated: index.truncated || outgoing_omitted || incoming_omitted || broken_omitted,
        })
    })
    .await
    .map_err(|error| format!("リンク情報の取得に失敗しました: {error}"))?
}

#[cfg(test)]
mod tests;
