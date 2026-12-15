//! Parse link targets and resolve Markdown and wiki references for the index and validation.
use super::documents::collect_source_markdown_paths_with_status;
use super::paths::{is_markdown_link_candidate, resolve_directory_index};
use super::SourceBackend;
use crate::commands::{file::AllowedRoots, wiki};
use pulldown_cmark::{Event, Parser, Tag, TagEnd};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    ops::Range,
};

pub(super) const MAX_BACKLINK_CANDIDATE_INSPECTIONS: usize = 1_000_000;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum DocumentLinkKind {
    Wiki,
    Markdown,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ExtractedDocumentLink {
    pub(super) raw_target: String,
    pub(super) anchor: Option<String>,
    pub(super) kind: DocumentLinkKind,
}

fn split_link_target(raw_target: &str) -> Option<(String, Option<String>)> {
    let trimmed = raw_target.trim();
    if trimmed.is_empty() || trimmed.contains('?') {
        return None;
    }
    let (target, anchor) = trimmed
        .split_once('#')
        .map_or((trimmed, None), |(target, anchor)| {
            let anchor = anchor.trim();
            (target, (!anchor.is_empty()).then(|| anchor.to_string()))
        });
    let target = target.trim();
    (!target.is_empty()).then(|| (target.to_string(), anchor))
}

pub(super) fn has_uri_scheme(target: &str) -> bool {
    let Some((scheme, _)) = target.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic())
        && chars.all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '+' | '-' | '.')
        })
}

pub(super) fn is_absolute_link_target(target: &str) -> bool {
    let normalized = target.replace('\\', "/");
    normalized.starts_with('/')
        || normalized
            .as_bytes()
            .get(1)
            .is_some_and(|byte| *byte == b':')
}

fn next_wiki_link_range(raw: &str, offset: &mut usize) -> Option<Range<usize>> {
    let mut start = *offset + raw[*offset..].find("[[")?;
    let mut position = start + 2;
    let bytes = raw.as_bytes();
    while position + 1 < bytes.len() {
        match (bytes[position], bytes[position + 1]) {
            (b'[', b'[') => {
                // Recover at the next non-overlapping opener without re-reading the suffix.
                start = position;
                position += 2;
            }
            (b']', b']') => {
                *offset = position + 2;
                return Some(start..*offset);
            }
            _ => position += 1,
        }
    }
    None
}

fn wiki_link_excluded_ranges(raw: &str) -> Vec<Range<usize>> {
    let mut excluded_ranges = Vec::new();
    let mut code_block_start = None;
    for (event, range) in Parser::new(raw).into_offset_iter() {
        match event {
            Event::Start(Tag::CodeBlock(_)) => code_block_start = Some(range.start),
            Event::End(TagEnd::CodeBlock) => {
                if let Some(start) = code_block_start.take() {
                    excluded_ranges.push(start..range.end);
                }
            }
            Event::Code(_) if code_block_start.is_none() => excluded_ranges.push(range),
            Event::Html(_) | Event::InlineHtml(_) if code_block_start.is_none() => {
                excluded_ranges.push(range)
            }
            _ => {}
        }
    }
    if let Some(start) = code_block_start {
        excluded_ranges.push(start..raw.len());
    }
    excluded_ranges.sort_by_key(|range| range.start);
    excluded_ranges
}

fn wiki_link_contents(raw: &str) -> impl Iterator<Item = &str> + '_ {
    let first = raw.find("[[");
    // Ordinary Markdown without a Wiki opener needs no exclusion scan.
    let excluded_ranges = first.map_or_else(Vec::new, |_| wiki_link_excluded_ranges(raw));
    let mut offset = first.unwrap_or(raw.len());
    let mut excluded_index = 0;
    std::iter::from_fn(move || {
        while let Some(candidate) = next_wiki_link_range(raw, &mut offset) {
            while excluded_ranges
                .get(excluded_index)
                .is_some_and(|range| range.end <= candidate.start)
            {
                excluded_index += 1;
            }
            if excluded_ranges
                .get(excluded_index)
                .is_some_and(|range| range.start < candidate.end)
            {
                continue;
            }
            let escaped = raw[..candidate.start]
                .bytes()
                .rev()
                .take_while(|byte| *byte == b'\\')
                .count()
                % 2
                == 1;
            let inner = &raw[candidate.start + 2..candidate.end - 2];
            if !escaped && !inner.contains([']', '\n']) {
                return Some(inner);
            }
        }
        None
    })
    .fuse()
}

fn extract_wiki_links(raw: &str, limit: usize) -> (Vec<ExtractedDocumentLink>, bool) {
    let mut targets = Vec::new();
    let mut truncated = false;
    for inner in wiki_link_contents(raw) {
        let raw_target = inner.split_once('|').map_or(inner, |(target, _)| target);
        let Some((target, anchor)) = split_link_target(raw_target) else {
            continue;
        };
        if is_absolute_link_target(&target) || has_uri_scheme(&target) {
            continue;
        }
        if target.len() > wiki::MAX_WIKI_TARGET_BYTES {
            truncated = true;
            continue;
        }
        if targets.len() >= limit {
            return (targets, true);
        }
        targets.push(ExtractedDocumentLink {
            raw_target: target,
            anchor,
            kind: DocumentLinkKind::Wiki,
        });
    }
    (targets, truncated)
}

fn extract_markdown_links(raw: &str, limit: usize) -> (Vec<ExtractedDocumentLink>, bool) {
    let mut links = Vec::new();
    for event in Parser::new(raw) {
        let Event::Start(Tag::Link { dest_url, .. }) = event else {
            continue;
        };
        let destination = dest_url.as_ref().trim();
        if destination.starts_with('#') || has_uri_scheme(destination) {
            continue;
        }
        let Some((target, anchor)) = split_link_target(destination) else {
            continue;
        };
        let Some(_) = decode_percent_encoded_target(&target) else {
            continue;
        };
        if target.len() > wiki::MAX_WIKI_TARGET_BYTES {
            return (links, true);
        }
        if links.len() >= limit {
            return (links, true);
        }
        links.push(ExtractedDocumentLink {
            raw_target: target,
            anchor,
            kind: DocumentLinkKind::Markdown,
        });
    }
    (links, false)
}

pub(super) fn extract_document_links(
    raw: &str,
    include_wiki_links: bool,
    limit: usize,
) -> (Vec<ExtractedDocumentLink>, bool) {
    let (mut links, mut truncated) = if include_wiki_links {
        extract_wiki_links(raw, limit)
    } else {
        (Vec::new(), false)
    };
    let remaining = limit.saturating_sub(links.len());
    let (markdown_links, markdown_truncated) = extract_markdown_links(raw, remaining);
    links.extend(markdown_links);
    truncated |= markdown_truncated;
    (links, truncated)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ExtractedImageReference {
    pub(super) raw_target: String,
}

pub(super) fn extract_image_references(
    raw: &str,
    limit: usize,
) -> (Vec<ExtractedImageReference>, bool) {
    let mut images = Vec::new();
    for event in Parser::new(raw) {
        let Event::Start(Tag::Image { dest_url, .. }) = event else {
            continue;
        };
        let target = dest_url.as_ref().trim();
        if target.is_empty() || (has_uri_scheme(target) && !is_absolute_link_target(target)) {
            continue;
        }
        if target.len() > wiki::MAX_WIKI_TARGET_BYTES || images.len() >= limit {
            return (images, true);
        }
        images.push(ExtractedImageReference {
            raw_target: target.to_string(),
        });
    }
    (images, false)
}

pub(super) fn extract_same_document_markdown_anchors(
    raw: &str,
    limit: usize,
) -> (Vec<ExtractedDocumentLink>, bool) {
    let mut links = Vec::new();
    for event in Parser::new(raw) {
        let Event::Start(Tag::Link { dest_url, .. }) = event else {
            continue;
        };
        let destination = dest_url.as_ref().trim();
        let Some(anchor) = destination
            .strip_prefix('#')
            .filter(|anchor| !anchor.is_empty())
        else {
            continue;
        };
        if anchor.len() > wiki::MAX_WIKI_TARGET_BYTES || links.len() >= limit {
            return (links, true);
        }
        links.push(ExtractedDocumentLink {
            raw_target: String::new(),
            anchor: Some(anchor.to_string()),
            kind: DocumentLinkKind::Markdown,
        });
    }
    (links, false)
}

pub(super) fn extract_same_document_wiki_anchors(
    raw: &str,
    limit: usize,
) -> (Vec<ExtractedDocumentLink>, bool) {
    let mut links = Vec::new();
    for inner in wiki_link_contents(raw) {
        let target = inner
            .split_once('|')
            .map_or(inner, |(target, _)| target)
            .trim();
        if let Some(anchor) = target.strip_prefix('#').filter(|anchor| !anchor.is_empty()) {
            if anchor.len() > wiki::MAX_WIKI_TARGET_BYTES || links.len() >= limit {
                return (links, true);
            }
            links.push(ExtractedDocumentLink {
                raw_target: String::new(),
                anchor: Some(anchor.to_string()),
                kind: DocumentLinkKind::Wiki,
            });
        }
    }
    (links, false)
}

#[cfg(test)]
fn extract_wiki_targets(raw: &str, limit: usize) -> (Vec<String>, bool) {
    let (links, truncated) = extract_wiki_links(raw, limit);
    (
        links.into_iter().map(|link| link.raw_target).collect(),
        truncated,
    )
}

pub(super) enum MarkdownLinkResolution {
    Resolved(String),
    Missing,
    Excluded,
}

pub(super) fn decode_percent_encoded_target(raw: &str) -> Option<String> {
    fn hex_value(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }

    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] != b'%' {
            decoded.push(bytes[index]);
            index += 1;
            continue;
        }
        let high = hex_value(*bytes.get(index + 1)?)?;
        let low = hex_value(*bytes.get(index + 2)?)?;
        decoded.push((high << 4) | low);
        index += 3;
    }
    String::from_utf8(decoded).ok()
}

pub(super) fn resolve_markdown_link(
    current_path: &str,
    raw_target: &str,
    backend: &SourceBackend,
    exact_paths: &HashSet<String>,
    native_paths_lower: &HashMap<String, String>,
    roots: &AllowedRoots,
) -> MarkdownLinkResolution {
    let Some(decoded_target) = decode_percent_encoded_target(raw_target) else {
        return MarkdownLinkResolution::Excluded;
    };
    let normalized_target = decoded_target.replace('\\', "/");
    let source_root_relative =
        normalized_target.starts_with('/') && !normalized_target.starts_with("//");
    if normalized_target.contains('\0')
        || normalized_target.starts_with("//")
        || (!source_root_relative && has_uri_scheme(&normalized_target))
        || normalized_target
            .as_bytes()
            .get(1)
            .is_some_and(|byte| *byte == b':')
    {
        return MarkdownLinkResolution::Excluded;
    }
    let parent = current_path
        .rsplit_once('/')
        .map_or("", |(parent, _)| parent);
    let combined = if source_root_relative {
        normalized_target.trim_start_matches('/').to_string()
    } else if parent.is_empty() {
        normalized_target
    } else {
        format!("{parent}/{normalized_target}")
    };
    let Ok(resolved) = resolve_directory_index(backend, &combined, roots) else {
        return MarkdownLinkResolution::Excluded;
    };
    if exact_paths.contains(&resolved) {
        return MarkdownLinkResolution::Resolved(resolved);
    }
    if matches!(backend, SourceBackend::Native(_)) {
        if let Some(actual) = native_paths_lower.get(&resolved.to_lowercase()) {
            return MarkdownLinkResolution::Resolved(actual.clone());
        }
    }
    if is_markdown_link_candidate(backend, &resolved, &combined, roots) {
        MarkdownLinkResolution::Missing
    } else {
        MarkdownLinkResolution::Excluded
    }
}

pub(super) struct LinkCandidates {
    pub(super) paths: Vec<String>,
    pub(super) wiki: wiki::WikiFileIndex,
    pub(super) exact_paths: HashSet<String>,
    pub(super) native_paths_lower: HashMap<String, String>,
    pub(super) truncated: bool,
}

impl LinkCandidates {
    pub(super) fn collect(
        backend: &SourceBackend,
        roots: &AllowedRoots,
        respect_gitignore: bool,
        entry_limit: usize,
    ) -> Result<Self, String> {
        // 解決候補は前方Wikiリンクと同じく隠し文書も含める。表示設定は参照元を
        // 一覧へ出すかだけに適用し、隠し文書の存在で解決先が変わる規則を維持する。
        let (mut candidate_paths, paths_truncated) = collect_source_markdown_paths_with_status(
            backend,
            true,
            respect_gitignore && backend.capabilities().respect_gitignore,
            roots,
            entry_limit,
        )?;
        candidate_paths.sort_by_key(|path| path.to_lowercase());

        let files = wiki::WikiFileIndex::new(&candidate_paths);
        let exact_paths = candidate_paths.iter().cloned().collect::<HashSet<_>>();
        let native_paths_lower = candidate_paths
            .iter()
            .map(|path| (path.to_lowercase(), path.clone()))
            .collect::<HashMap<_, _>>();

        Ok(Self {
            paths: candidate_paths,
            wiki: files,
            exact_paths,
            native_paths_lower,
            truncated: paths_truncated,
        })
    }
}

#[cfg(test)]
mod tests;
