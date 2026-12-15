//! Image and heading validation with independent concurrency and response limits.
use super::archive::ZipEntryKind;
use super::documents::{read_source_text, read_source_text_with_limit};
use super::links::{
    decode_percent_encoded_target, extract_document_links, extract_image_references,
    extract_same_document_markdown_anchors, extract_same_document_wiki_anchors, has_uri_scheme,
    is_absolute_link_target, resolve_markdown_link, DocumentLinkKind, LinkCandidates,
    MarkdownLinkResolution, MAX_BACKLINK_CANDIDATE_INSPECTIONS,
};
use super::paths::{ensure_native_source_path, is_markdown_virtual_path, normalize_virtual_path};
use super::{DocumentRef, SourceBackend, SourceRegistry, MAX_ARCHIVE_ENTRIES};
use crate::commands::{
    file::{
        image_mime_type, normalize_path_for_frontend,
        readers::native_image_mime_type,
        safe_outline::{extract_safe_outline, SafeOutlineHeading},
        AllowedRoots, MAX_MARKDOWN_BYTES,
    },
    wiki,
};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::State;

const MAX_REFERENCE_VALIDATION_DOCUMENTS: usize = 64;
const MAX_REFERENCE_VALIDATION_TOTAL_BYTES: usize = 32 * 1024 * 1024;
const MAX_REFERENCE_VALIDATION_ITEMS: usize = 500;
const MAX_REFERENCE_IMAGE_REFERENCES: usize = 2_000;
const MAX_REFERENCE_IMAGE_STRING_BYTES: usize = 128 * 1024;
const MAX_REFERENCE_LINK_STRING_BYTES: usize = 256 * 1024;
const MAX_REFERENCE_HEADING_STRING_BYTES: usize = 512 * 1024;
const MAX_REFERENCE_VALIDATION_BYTES: usize = 1024 * 1024;
static REFERENCE_VALIDATION_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct ReferenceValidationGuard;

impl ReferenceValidationGuard {
    fn acquire() -> Result<Self, String> {
        REFERENCE_VALIDATION_IN_FLIGHT
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "別の参照検証を処理中です".to_string())
    }
}

impl Drop for ReferenceValidationGuard {
    fn drop(&mut self) {
        REFERENCE_VALIDATION_IN_FLIGHT.store(false, Ordering::Release);
    }
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ReferenceProblemKind {
    Image,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum ReferenceProblemStatus {
    Missing,
    OutsideSource,
    Unverifiable,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceReferenceProblem {
    kind: ReferenceProblemKind,
    raw_target: String,
    status: ReferenceProblemStatus,
    reference_count: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HeadingValidationReference {
    pub(super) document: DocumentRef,
    raw_target: String,
    anchor: String,
    kind: DocumentLinkKind,
    reference_count: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HeadingValidationDocument {
    document: DocumentRef,
    headings: Vec<SafeOutlineHeading>,
    complete: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceValidationResponse {
    image_problems: Vec<SourceReferenceProblem>,
    pub(super) heading_references: Vec<HeadingValidationReference>,
    heading_documents: Vec<HeadingValidationDocument>,
    truncated: bool,
}

fn validate_image_reference(
    backend: &SourceBackend,
    source_path: &str,
    raw_target: &str,
    roots: &AllowedRoots,
) -> Option<ReferenceProblemStatus> {
    let path = match resolve_relative_virtual_target(backend, source_path, raw_target) {
        Ok(path) => path,
        Err(status) => return Some(status),
    };
    match backend {
        SourceBackend::Native(source) => {
            let candidate = source.root.join(&path);
            let (canonical, metadata) =
                match roots.inspect_share_checked_path(&candidate.to_string_lossy()) {
                    Ok(Some((canonical, _))) if !canonical.starts_with(&source.root) => {
                        return Some(ReferenceProblemStatus::OutsideSource);
                    }
                    Ok(Some(found)) => found,
                    Ok(None) => return Some(ReferenceProblemStatus::Missing),
                    Err(_) => return Some(ReferenceProblemStatus::Unverifiable),
                };
            if !metadata.is_file() || native_image_mime_type(&canonical).is_none() {
                return Some(ReferenceProblemStatus::Unverifiable);
            }
            match crate::commands::file::trusted_paths::open_allowed_file(
                roots,
                &canonical.to_string_lossy(),
            ) {
                Ok((file, final_path))
                    if ensure_native_source_path(source, &final_path).is_ok()
                        && file.metadata().is_ok_and(|metadata| metadata.is_file()) =>
                {
                    native_image_mime_type(&final_path)
                        .is_none()
                        .then_some(ReferenceProblemStatus::Unverifiable)
                }
                Ok(_) => Some(ReferenceProblemStatus::OutsideSource),
                _ => Some(ReferenceProblemStatus::Unverifiable),
            }
        }
        SourceBackend::Zip(source) => {
            if image_mime_type(Path::new(&path)).is_none() {
                return Some(ReferenceProblemStatus::Unverifiable);
            }
            match source.entry_kind(&path) {
                Some(ZipEntryKind::File) => None,
                Some(_) => Some(ReferenceProblemStatus::Unverifiable),
                None => Some(ReferenceProblemStatus::Missing),
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct AggregatedHeadingReferenceKey {
    target_path: String,
    raw_target: String,
    anchor: String,
    kind: DocumentLinkKind,
}

fn safe_reference_label(raw_target: &str) -> String {
    let target = raw_target.trim();
    let normalized = target.replace('\\', "/");
    if normalized.starts_with("//")
        || normalized
            .as_bytes()
            .get(1)
            .is_some_and(|byte| *byte == b':')
    {
        return "<absolute-path>".to_string();
    }
    target.chars().take(1_024).collect()
}

fn estimated_json_string_bytes(bytes: usize, overhead: usize) -> usize {
    bytes.saturating_mul(6).saturating_add(overhead)
}

#[derive(Clone, Copy)]
struct ReferenceValidationLimits {
    max_candidate_entries: usize,
    max_documents: usize,
    max_total_bytes: usize,
}

const REFERENCE_VALIDATION_LIMITS: ReferenceValidationLimits = ReferenceValidationLimits {
    max_candidate_entries: MAX_ARCHIVE_ENTRIES,
    max_documents: MAX_REFERENCE_VALIDATION_DOCUMENTS,
    max_total_bytes: MAX_REFERENCE_VALIDATION_TOTAL_BYTES,
};

pub(super) fn build_reference_validation(
    document: &DocumentRef,
    include_wiki_links: bool,
    respect_gitignore: bool,
    roots: &AllowedRoots,
    registry: &SourceRegistry,
) -> Result<ReferenceValidationResponse, String> {
    build_reference_validation_with_limits(
        document,
        include_wiki_links,
        respect_gitignore,
        roots,
        registry,
        REFERENCE_VALIDATION_LIMITS,
    )
}

fn build_reference_validation_with_limits(
    document: &DocumentRef,
    include_wiki_links: bool,
    respect_gitignore: bool,
    roots: &AllowedRoots,
    registry: &SourceRegistry,
    limits: ReferenceValidationLimits,
) -> Result<ReferenceValidationResponse, String> {
    let source_path = normalize_virtual_path(&document.path)?;
    if !is_markdown_virtual_path(&source_path) {
        return Err("Markdown文書を指定してください".to_string());
    }
    let backend = registry.get(&document.source_id)?;
    if let SourceBackend::Native(source) = backend.as_ref() {
        source
            .scan_directory()?
            .verify_current(&source.root, roots)?;
    }
    let mut zip_archive = match backend.as_ref() {
        SourceBackend::Zip(source) => Some(source.lock_archive()?),
        SourceBackend::Native(_) => None,
    };
    let raw = read_source_text(&backend, &source_path, roots, zip_archive.as_deref_mut())?;
    let mut remaining_response_bytes = MAX_REFERENCE_VALIDATION_BYTES;

    let (images, images_truncated) = extract_image_references(&raw, MAX_REFERENCE_IMAGE_REFERENCES);
    let mut image_counts = HashMap::<(String, ReferenceProblemStatus), usize>::new();
    for image in images {
        if let Some(status) =
            validate_image_reference(&backend, &source_path, &image.raw_target, roots)
        {
            let label = safe_reference_label(&image.raw_target);
            *image_counts.entry((label, status)).or_default() += 1;
        }
    }
    let mut image_problems = image_counts
        .into_iter()
        .map(
            |((raw_target, status), reference_count)| SourceReferenceProblem {
                kind: ReferenceProblemKind::Image,
                raw_target,
                status,
                reference_count,
            },
        )
        .collect::<Vec<_>>();
    image_problems.sort_by(|left, right| left.raw_target.cmp(&right.raw_target));
    let mut image_string_bytes = 0usize;
    let image_count = image_problems.len();
    image_problems.retain(|problem| {
        let next = image_string_bytes.saturating_add(problem.raw_target.len());
        let response_bytes = estimated_json_string_bytes(problem.raw_target.len(), 128);
        if next > MAX_REFERENCE_IMAGE_STRING_BYTES || response_bytes > remaining_response_bytes {
            false
        } else {
            image_string_bytes = next;
            remaining_response_bytes -= response_bytes;
            true
        }
    });

    let (mut links, links_truncated) =
        extract_document_links(&raw, include_wiki_links, MAX_REFERENCE_VALIDATION_ITEMS);
    let remaining = MAX_REFERENCE_VALIDATION_ITEMS.saturating_sub(links.len());
    let (same_markdown, same_markdown_truncated) =
        extract_same_document_markdown_anchors(&raw, remaining);
    links.extend(same_markdown);
    let remaining = MAX_REFERENCE_VALIDATION_ITEMS.saturating_sub(links.len());
    let (same_wiki, same_wiki_truncated) = if include_wiki_links {
        extract_same_document_wiki_anchors(&raw, remaining)
    } else {
        (Vec::new(), false)
    };
    links.extend(same_wiki);

    let current_dir = wiki::parent_components_lower(&source_path);
    let mut inspections = 0usize;
    let mut heading_counts = HashMap::<AggregatedHeadingReferenceKey, usize>::new();
    let mut candidates: Option<LinkCandidates> = None;
    let mut truncated = images_truncated
        || links_truncated
        || same_markdown_truncated
        || same_wiki_truncated
        || image_problems.len() < image_count;
    for link in links {
        let Some(anchor) = link.anchor.filter(|anchor| !anchor.is_empty()) else {
            continue;
        };
        let target_path = if link.raw_target.is_empty() {
            Some(source_path.clone())
        } else {
            let candidates = match candidates {
                Some(ref existing) => existing,
                None => {
                    let loaded = LinkCandidates::collect(
                        &backend,
                        roots,
                        respect_gitignore,
                        limits.max_candidate_entries,
                    )?;
                    truncated |= loaded.truncated;
                    candidates.insert(loaded)
                }
            };
            match link.kind {
                DocumentLinkKind::Wiki => match candidates.wiki.resolve_target(
                    &link.raw_target,
                    &current_dir,
                    &mut inspections,
                    MAX_BACKLINK_CANDIDATE_INSPECTIONS,
                ) {
                    Ok(resolved) => resolved,
                    Err(_) => {
                        truncated = true;
                        break;
                    }
                },
                DocumentLinkKind::Markdown => match resolve_markdown_link(
                    &source_path,
                    &link.raw_target,
                    &backend,
                    &candidates.exact_paths,
                    &candidates.native_paths_lower,
                    roots,
                ) {
                    MarkdownLinkResolution::Resolved(resolved) => Some(resolved),
                    MarkdownLinkResolution::Missing | MarkdownLinkResolution::Excluded => None,
                },
            }
        };
        let Some(target_path) = target_path else {
            continue;
        };
        if heading_counts.len() >= MAX_REFERENCE_VALIDATION_ITEMS {
            truncated = true;
            break;
        }
        let key = AggregatedHeadingReferenceKey {
            target_path,
            raw_target: safe_reference_label(&link.raw_target),
            anchor,
            kind: link.kind,
        };
        *heading_counts.entry(key).or_default() += 1;
    }

    let mut heading_references = heading_counts
        .into_iter()
        .map(|(key, reference_count)| HeadingValidationReference {
            document: DocumentRef {
                source_id: document.source_id.clone(),
                path: key.target_path,
            },
            raw_target: key.raw_target,
            anchor: key.anchor,
            kind: key.kind,
            reference_count,
        })
        .collect::<Vec<_>>();
    heading_references.sort_by(|left, right| {
        left.document
            .path
            .cmp(&right.document.path)
            .then_with(|| left.anchor.cmp(&right.anchor))
    });
    let mut reference_string_bytes = 0usize;
    let reference_count = heading_references.len();
    heading_references.retain(|reference| {
        let bytes = reference
            .document
            .path
            .len()
            .saturating_add(reference.raw_target.len())
            .saturating_add(reference.anchor.len());
        let next = reference_string_bytes.saturating_add(bytes);
        let response_bytes = estimated_json_string_bytes(
            bytes.saturating_add(reference.document.source_id.len()),
            256,
        );
        if next > MAX_REFERENCE_LINK_STRING_BYTES || response_bytes > remaining_response_bytes {
            false
        } else {
            reference_string_bytes = next;
            remaining_response_bytes -= response_bytes;
            true
        }
    });
    truncated |= heading_references.len() < reference_count;

    let mut target_paths = heading_references
        .iter()
        .map(|reference| reference.document.path.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    target_paths.sort();
    if target_paths.len() > limits.max_documents {
        target_paths.truncate(limits.max_documents);
        truncated = true;
    }
    let mut total_bytes = raw.len();
    let mut heading_string_bytes = 0usize;
    let mut heading_budget_exhausted = false;
    let mut heading_documents = Vec::with_capacity(target_paths.len());
    for target_path in target_paths {
        let target_raw = if target_path == source_path {
            Some(raw.clone())
        } else {
            let remaining = limits.max_total_bytes.saturating_sub(total_bytes);
            if remaining == 0 {
                truncated = true;
                None
            } else {
                match read_source_text_with_limit(
                    &backend,
                    &target_path,
                    roots,
                    zip_archive.as_deref_mut(),
                    (remaining as u64).min(MAX_MARKDOWN_BYTES),
                ) {
                    Ok(Some(target_raw)) => {
                        total_bytes = total_bytes.saturating_add(target_raw.len());
                        Some(target_raw)
                    }
                    Ok(None) => {
                        truncated = true;
                        None
                    }
                    Err(_) => None,
                }
            }
        };
        let (mut headings, mut complete) = match target_raw {
            Some(target_raw) => {
                let outline = extract_safe_outline(&target_raw);
                (outline.headings, !outline.truncated)
            }
            None => (Vec::new(), false),
        };
        let document_response_bytes = estimated_json_string_bytes(
            document.source_id.len().saturating_add(target_path.len()),
            128,
        );
        if document_response_bytes > remaining_response_bytes {
            truncated = true;
            continue;
        }
        remaining_response_bytes -= document_response_bytes;
        let heading_count = headings.len();
        headings.retain(|heading| {
            if heading_budget_exhausted {
                return false;
            }
            let bytes = heading
                .text
                .len()
                .saturating_add(heading.anchor_text.len())
                .saturating_add(heading.id.len());
            let next = heading_string_bytes.saturating_add(bytes);
            let response_bytes = estimated_json_string_bytes(bytes, 128);
            if next > MAX_REFERENCE_HEADING_STRING_BYTES
                || response_bytes > remaining_response_bytes
            {
                heading_budget_exhausted = true;
                false
            } else {
                heading_string_bytes = next;
                remaining_response_bytes -= response_bytes;
                true
            }
        });
        if headings.len() < heading_count {
            complete = false;
            truncated = true;
        }
        heading_documents.push(HeadingValidationDocument {
            document: DocumentRef {
                source_id: document.source_id.clone(),
                path: target_path,
            },
            headings,
            complete,
        });
    }
    if image_problems.len() > MAX_REFERENCE_VALIDATION_ITEMS {
        image_problems.truncate(MAX_REFERENCE_VALIDATION_ITEMS);
        truncated = true;
    }
    Ok(ReferenceValidationResponse {
        image_problems,
        heading_references,
        heading_documents,
        truncated,
    })
}

#[tauri::command]
pub async fn get_source_reference_validation(
    document: DocumentRef,
    respect_gitignore: bool,
    include_wiki_links: bool,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<ReferenceValidationResponse, String> {
    let guard = ReferenceValidationGuard::acquire()?;
    let roots = roots.inner().clone();
    let registry = registry.inner().clone();
    let response = tauri::async_runtime::spawn_blocking(move || {
        build_reference_validation(
            &document,
            include_wiki_links,
            respect_gitignore,
            &roots,
            &registry,
        )
    })
    .await
    .map_err(|error| format!("参照検証の取得に失敗しました: {error}"))?;
    drop(guard);
    response
}

fn resolve_relative_virtual_target(
    backend: &SourceBackend,
    source_path: &str,
    raw_target: &str,
) -> Result<String, ReferenceProblemStatus> {
    let path_only = raw_target
        .split_once('#')
        .map_or(raw_target, |(path, _)| path);
    if path_only.contains('?') || path_only.contains('\0') {
        return Err(ReferenceProblemStatus::Unverifiable);
    }
    let decoded =
        decode_percent_encoded_target(path_only).ok_or(ReferenceProblemStatus::Unverifiable)?;
    if decoded.is_empty() {
        return Err(ReferenceProblemStatus::OutsideSource);
    }
    let normalized_target = decoded.replace('\\', "/");
    if normalized_target.starts_with('/') && !normalized_target.starts_with("//") {
        return normalize_virtual_path(normalized_target.trim_start_matches('/'))
            .map_err(|_| ReferenceProblemStatus::OutsideSource);
    }
    if is_absolute_link_target(&normalized_target) {
        let SourceBackend::Native(source) = backend else {
            return Err(ReferenceProblemStatus::OutsideSource);
        };
        let root = normalize_path_for_frontend(&source.root).replace('\\', "/");
        let root = root.trim_end_matches('/');
        let boundary = root.len();
        if !normalized_target
            .get(..boundary)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(root))
            || normalized_target.as_bytes().get(boundary) != Some(&b'/')
        {
            return Err(ReferenceProblemStatus::OutsideSource);
        }
        return normalize_virtual_path(&normalized_target[boundary + 1..])
            .map_err(|_| ReferenceProblemStatus::OutsideSource);
    }
    if has_uri_scheme(&decoded) {
        return Err(ReferenceProblemStatus::OutsideSource);
    }
    let parent = source_path
        .rsplit_once('/')
        .map_or("", |(parent, _)| parent);
    let combined = if parent.is_empty() {
        normalized_target
    } else {
        format!("{parent}/{normalized_target}")
    };
    normalize_virtual_path(&combined).map_err(|_| ReferenceProblemStatus::OutsideSource)
}

#[cfg(test)]
mod tests;
