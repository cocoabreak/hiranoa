//! Prefix-only link previews scoped to the current source and originating window.
use super::archive::{ZipEntryKind, ZipSource};
use super::paths::{
    ensure_native_source_path, is_markdown_link_candidate, is_markdown_virtual_path,
    normalize_virtual_path, resolve_directory_index, resolve_native_path,
};
use super::{DocumentRef, NativeSource, SourceBackend, SourceRegistry};
use crate::commands::{
    file::{AllowedRoots, MAX_MARKDOWN_BYTES},
    window::{LinkGraphWindowState, LINK_GRAPH_WINDOW_LABEL, MAIN_WINDOW_LABEL},
};
use serde::Serialize;
use std::io::Read;
use tauri::{State, WebviewWindow};

pub(super) const MAX_LINK_PREVIEW_BYTES: u64 = 256 * 1024;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum LinkPreviewReadResponse {
    Ready {
        path: String,
        #[serde(rename = "rawPrefix")]
        raw_prefix: String,
        #[serde(rename = "byteSize")]
        byte_size: u64,
        truncated: bool,
        #[serde(rename = "sourceGeneration")]
        source_generation: u64,
    },
    Missing {
        #[serde(rename = "sourceGeneration")]
        source_generation: u64,
    },
    Excluded {
        #[serde(rename = "sourceGeneration")]
        source_generation: u64,
    },
}

fn decode_link_preview_prefix(
    mut bytes: Vec<u8>,
    byte_size: u64,
) -> Result<(String, bool), String> {
    let mut truncated =
        byte_size > MAX_LINK_PREVIEW_BYTES || bytes.len() as u64 > MAX_LINK_PREVIEW_BYTES;
    bytes.truncate(MAX_LINK_PREVIEW_BYTES as usize);
    match std::str::from_utf8(&bytes) {
        Ok(raw) => Ok((raw.to_string(), truncated)),
        Err(error) if error.error_len().is_none() => {
            bytes.truncate(error.valid_up_to());
            truncated = true;
            String::from_utf8(bytes)
                .map(|raw| (raw, truncated))
                .map_err(|_| "MarkdownプレビューをUTF-8として読み取れません".to_string())
        }
        Err(_) => Err("MarkdownプレビューをUTF-8として読み取れません".to_string()),
    }
}

pub(super) fn read_native_link_preview(
    source: &NativeSource,
    target: &DocumentRef,
    roots: &AllowedRoots,
    source_generation: u64,
) -> Result<LinkPreviewReadResponse, String> {
    let relative = normalize_virtual_path(&target.path)?;
    if !is_markdown_virtual_path(&relative) {
        return Err("Markdownファイル（.md / .markdown）のみプレビューできます".to_string());
    }
    let candidate = source.root.join(&relative);
    match roots.inspect_allowed_path(&candidate.to_string_lossy())? {
        Some((canonical, _)) => ensure_native_source_path(source, &canonical)?,
        None => {
            return Ok(LinkPreviewReadResponse::Missing { source_generation });
        }
    }
    let (file, canonical) = crate::commands::file::trusted_paths::open_allowed_file(
        roots,
        &candidate.to_string_lossy(),
    )?;
    if !canonical.starts_with(&source.root) {
        return Err("ソースのルート外はプレビューできません".to_string());
    }
    if !crate::commands::has_markdown_extension(&canonical) {
        return Err("Markdownファイル（.md / .markdown）のみプレビューできます".to_string());
    }
    let byte_size = file.metadata().map_err(|error| error.to_string())?.len();
    let mut bytes = Vec::with_capacity(MAX_LINK_PREVIEW_BYTES as usize + 1);
    file.take(MAX_LINK_PREVIEW_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Markdownプレビューを読み取れませんでした: {error}"))?;
    if byte_size <= MAX_LINK_PREVIEW_BYTES && bytes.len() as u64 != byte_size {
        return Err("プレビュー対象が読み込み中に変更されました".to_string());
    }
    let (raw_prefix, truncated) = decode_link_preview_prefix(bytes, byte_size)?;
    Ok(LinkPreviewReadResponse::Ready {
        path: target.path.clone(),
        raw_prefix,
        byte_size,
        truncated,
        source_generation,
    })
}

pub(super) fn read_zip_link_preview(
    source: &ZipSource,
    target: &DocumentRef,
    source_generation: u64,
) -> Result<LinkPreviewReadResponse, String> {
    let path = normalize_virtual_path(&target.path)?;
    if !is_markdown_virtual_path(&path) {
        return Err("Markdownファイル（.md / .markdown）のみプレビューできます".to_string());
    }
    let Some((bytes, byte_size)) = source.read_prefix(&path, MAX_LINK_PREVIEW_BYTES)? else {
        return Ok(LinkPreviewReadResponse::Missing { source_generation });
    };
    let (raw_prefix, truncated) = decode_link_preview_prefix(bytes, byte_size)?;
    Ok(LinkPreviewReadResponse::Ready {
        path: target.path.clone(),
        raw_prefix,
        byte_size,
        truncated,
        source_generation,
    })
}

fn validate_preview_origin(
    backend: &SourceBackend,
    current: &DocumentRef,
    roots: &AllowedRoots,
) -> Result<(), String> {
    match backend {
        SourceBackend::Native(source) => {
            let path = resolve_native_path(source, &current.path, roots)?;
            if !crate::commands::has_markdown_extension(&path) {
                return Err("現在文書がMarkdownではありません".to_string());
            }
        }
        SourceBackend::Zip(source) => {
            let path = normalize_virtual_path(&current.path)?;
            if !is_markdown_virtual_path(&path)
                || source.entry_kind(&path) != Some(ZipEntryKind::File)
            {
                return Err("現在文書がソース内に見つかりません".to_string());
            }
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn read_source_link_preview(
    current: DocumentRef,
    target: DocumentRef,
    reading_guide: Option<bool>,
    window: WebviewWindow,
    graph_state: State<'_, LinkGraphWindowState>,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<LinkPreviewReadResponse, String> {
    match window.label() {
        MAIN_WINDOW_LABEL => {}
        LINK_GRAPH_WINDOW_LABEL if graph_state.allows_preview(&current, &target)? => {}
        LINK_GRAPH_WINDOW_LABEL => {
            return Err("現在のリンクグラフにない文書はプレビューできません".to_string());
        }
        _ => return Err("このウィンドウからは実行できません".to_string()),
    }
    ensure_same_preview_source(&current, &target)?;
    let (backend, source_generation) = registry.get_with_generation(&current.source_id)?;
    validate_preview_origin(backend.as_ref(), &current, &roots)?;
    if reading_guide == Some(true) {
        if current.path != target.path {
            return Ok(LinkPreviewReadResponse::Excluded { source_generation });
        }
        return read_guide_preview(&backend, &target, &roots, source_generation);
    }
    read_resolved_link_preview(&backend, target, &roots, source_generation)
}

// 読書案内は列挙済みの文書そのものだけを調べる。通常のリンクプレビューでは
// 開けない大容量文書も先頭を確認できるため、この上限を案内に限定する。
fn read_guide_preview(
    backend: &SourceBackend,
    target: &DocumentRef,
    roots: &AllowedRoots,
    source_generation: u64,
) -> Result<LinkPreviewReadResponse, String> {
    let excluded = LinkPreviewReadResponse::Excluded { source_generation };
    match backend {
        SourceBackend::Native(source) => {
            let response = read_native_link_preview(source, target, roots, source_generation)?;
            if matches!(response, LinkPreviewReadResponse::Ready { byte_size, .. } if byte_size > MAX_MARKDOWN_BYTES)
            {
                return Ok(excluded);
            }
            Ok(response)
        }
        SourceBackend::Zip(source) => {
            // 展開後の先頭だけでなく、展開に必要な圧縮入力にも上限を設ける。
            if source.compressed_size(&target.path) > MAX_MARKDOWN_BYTES
                || source
                    .uncompressed_size(&target.path)
                    .is_none_or(|size| size > MAX_MARKDOWN_BYTES)
            {
                return Ok(excluded);
            }
            read_zip_link_preview(source, target, source_generation)
        }
    }
}

pub(super) fn read_resolved_link_preview(
    backend: &SourceBackend,
    target: DocumentRef,
    roots: &AllowedRoots,
    source_generation: u64,
) -> Result<LinkPreviewReadResponse, String> {
    let raw_target = target.path.clone();
    let target = DocumentRef {
        path: resolve_directory_index(backend, &target.path, roots)?,
        ..target
    };
    if !is_markdown_virtual_path(&target.path) {
        return Ok(
            if is_markdown_link_candidate(backend, &target.path, &raw_target, roots) {
                LinkPreviewReadResponse::Missing { source_generation }
            } else {
                LinkPreviewReadResponse::Excluded { source_generation }
            },
        );
    }
    match backend {
        SourceBackend::Native(source) => {
            read_native_link_preview(source, &target, roots, source_generation)
        }
        SourceBackend::Zip(source) => read_zip_link_preview(source, &target, source_generation),
    }
}

fn ensure_same_preview_source(current: &DocumentRef, target: &DocumentRef) -> Result<(), String> {
    if current.source_id == target.source_id {
        Ok(())
    } else {
        Err("別のドキュメントソースはプレビューできません".to_string())
    }
}

#[cfg(test)]
mod tests;
