//! File listings, Markdown and image reads, and shared bounded collection for scans.
use super::archive::{list_zip_entries, read_zip_entry, read_zip_entry_from_archive, ZipEntryKind};
use super::paths::{
    ensure_native_source_path, is_markdown_virtual_path, normalize_virtual_path,
    open_native_source_file,
};
use super::{
    DocumentRef, NativeSource, SourceBackend, SourceEntry, SourceRegistry, MAX_ARCHIVE_ENTRIES,
};
use crate::commands::file::{
    build_markdown_content,
    directory_scan::SubdirectoryErrors,
    image_mime_type, read_dir_single_level,
    readers::{read_opened_image, UNSUPPORTED_IMAGE_FORMAT},
    AllowedRoots, MarkdownFileContent, MAX_IMAGE_BYTES, MAX_MARKDOWN_BYTES,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::State;

fn list_native_entries(
    source: &NativeSource,
    document: &DocumentRef,
    respect_gitignore: bool,
    roots: &AllowedRoots,
) -> Result<Vec<SourceEntry>, String> {
    let virtual_directory = normalize_virtual_path(&document.path)?;
    let (directory, _) = roots
        .inspect_allowed_path(&source.root.join(&virtual_directory).to_string_lossy())?
        .filter(|(_, metadata)| metadata.is_dir())
        .ok_or_else(|| "フォルダーを指定してください".to_string())?;
    ensure_native_source_path(source, &directory)?;
    Ok(read_dir_single_level(&directory, respect_gitignore, roots)
        .into_iter()
        .map(|entry| {
            let path = if virtual_directory.is_empty() {
                entry.name.clone()
            } else {
                format!("{virtual_directory}/{}", entry.name)
            };
            SourceEntry {
                name: entry.name,
                path: path.clone(),
                document: DocumentRef {
                    source_id: document.source_id.clone(),
                    path,
                },
                is_dir: entry.is_dir,
                is_hidden: entry.is_hidden,
                children: None,
            }
        })
        .collect())
}

#[tauri::command(async)]
pub fn list_source_entries(
    document: DocumentRef,
    respect_gitignore: bool,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<Vec<SourceEntry>, String> {
    let backend = registry.get(&document.source_id)?;
    match backend.as_ref() {
        SourceBackend::Native(source) => {
            list_native_entries(source, &document, respect_gitignore, &roots)
        }
        SourceBackend::Zip(source) => {
            let path = normalize_virtual_path(&document.path)?;
            if !path.is_empty() && source.entry_kind(&path) != Some(ZipEntryKind::Directory) {
                return Err("ZIP内のフォルダーが見つかりません".to_string());
            }
            Ok(list_zip_entries(source, &document))
        }
    }
}

#[tauri::command(async)]
pub fn read_source_markdown(
    document: DocumentRef,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<MarkdownFileContent, String> {
    let backend = registry.get(&document.source_id)?;
    match backend.as_ref() {
        SourceBackend::Native(source) => {
            let (mut file, final_path) = open_native_source_file(source, &document.path, &roots)?;
            if !crate::commands::has_markdown_extension(&final_path) {
                return Err("Markdownファイル（.md / .markdown）のみ読み込めます".to_string());
            }
            let byte_size = file.metadata().map_err(|error| error.to_string())?.len();
            if byte_size > MAX_MARKDOWN_BYTES {
                return Err("Markdownファイルは10MiB以下にしてください".to_string());
            }
            let mut raw = String::new();
            file.by_ref()
                .take(MAX_MARKDOWN_BYTES + 1)
                .read_to_string(&mut raw)
                .map_err(|error| format!("ファイル読み込みエラー: {error}"))?;
            if raw.len() as u64 > MAX_MARKDOWN_BYTES {
                return Err("Markdownファイルは10MiB以下にしてください".to_string());
            }
            let observed_size = byte_size.max(raw.len() as u64);
            Ok(build_markdown_content(raw, observed_size))
        }
        SourceBackend::Zip(source) => {
            let path = normalize_virtual_path(&document.path)?;
            if !is_markdown_virtual_path(&path) {
                return Err("Markdownファイル（.md / .markdown）のみ読み込めます".to_string());
            }
            let bytes = read_zip_entry(source, &path, MAX_MARKDOWN_BYTES, &roots)?;
            let byte_size = bytes.len() as u64;
            let raw = String::from_utf8(bytes)
                .map_err(|_| "ZIP内のMarkdownはUTF-8で保存してください".to_string())?;
            Ok(build_markdown_content(raw, byte_size))
        }
    }
}

#[tauri::command(async)]
pub fn read_source_image(
    document: DocumentRef,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<String, String> {
    let backend = registry.get(&document.source_id)?;
    match backend.as_ref() {
        SourceBackend::Native(source) => {
            let (file, final_path) = open_native_source_file(source, &document.path, &roots)?;
            read_opened_image(file, &final_path)
        }
        SourceBackend::Zip(source) => {
            let path = normalize_virtual_path(&document.path)?;
            let mime = image_mime_type(Path::new(&path)).ok_or(UNSUPPORTED_IMAGE_FORMAT)?;
            let bytes = read_zip_entry(source, &path, MAX_IMAGE_BYTES, &roots)?;
            Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
        }
    }
}

pub(super) fn collect_source_markdown_paths(
    backend: &SourceBackend,
    show_hidden_files: bool,
    respect_gitignore: bool,
    roots: &AllowedRoots,
) -> Result<Vec<String>, String> {
    collect_source_markdown_paths_with_status(
        backend,
        show_hidden_files,
        respect_gitignore,
        roots,
        MAX_ARCHIVE_ENTRIES,
    )
    .map(|(paths, _)| paths)
}

// 不正な文字の置換や名前中の区切り文字で別の文書を示さない。
fn listed_markdown_path(path: &Path) -> Option<String> {
    let relative = path.to_str()?.replace(std::path::MAIN_SEPARATOR, "/");
    let normalized = normalize_virtual_path(&relative).ok()?;
    (Path::new(&normalized) == path).then_some(normalized)
}

fn listed_paths(paths: Vec<PathBuf>) -> (Vec<String>, bool) {
    let count = paths.len();
    let paths: Vec<_> = paths
        .into_iter()
        .filter_map(|path| listed_markdown_path(&path))
        .collect();
    let omitted = paths.len() != count;
    (paths, omitted)
}

pub(super) fn collect_source_markdown_paths_with_status(
    backend: &SourceBackend,
    show_hidden_files: bool,
    respect_gitignore: bool,
    roots: &AllowedRoots,
    entry_limit: usize,
) -> Result<(Vec<String>, bool), String> {
    match backend {
        SourceBackend::Native(source) => {
            let (paths, truncated) = source
                .scan_directory()?
                .open_verified(&source.root, roots)?
                .markdown_paths(
                    show_hidden_files,
                    respect_gitignore,
                    entry_limit,
                    SubdirectoryErrors::Report,
                )?;
            let (paths, omitted) = listed_paths(paths);
            Ok((paths, truncated || omitted))
        }
        SourceBackend::Zip(source) => Ok((source.markdown_paths(show_hidden_files), false)),
    }
}

fn source_markdown_documents(
    backend: &SourceBackend,
    source_id: &str,
    show_hidden_files: bool,
    respect_gitignore: bool,
    roots: &AllowedRoots,
) -> Result<Vec<DocumentRef>, String> {
    let paths = collect_source_markdown_paths(
        backend,
        show_hidden_files,
        respect_gitignore && backend.capabilities().respect_gitignore,
        roots,
    )?;
    Ok(document_refs(paths, source_id))
}

fn document_refs(mut paths: Vec<String>, source_id: &str) -> Vec<DocumentRef> {
    paths.sort_by_key(|path| path.to_lowercase());
    paths
        .into_iter()
        .map(|path| DocumentRef {
            source_id: source_id.to_string(),
            path,
        })
        .collect()
}

// 呼び出し元が指定しない場合はクイックオープンの従来の配列を返す。
#[derive(Serialize)]
#[serde(untagged)]
pub enum MarkdownListing {
    Documents(Vec<DocumentRef>),
    Guide {
        documents: Vec<DocumentRef>,
        #[serde(rename = "entryLimit")]
        entry_limit: Option<usize>,
        incomplete: bool,
    },
}

fn reading_guide_listing(
    backend: &SourceBackend,
    source_id: &str,
    show_hidden: bool,
    respect_gitignore: bool,
    roots: &AllowedRoots,
    limit: usize,
) -> Result<MarkdownListing, String> {
    let (paths, entry_limit, incomplete) = match backend {
        SourceBackend::Native(source) => {
            let scan = source
                .scan_directory()?
                .open_verified(&source.root, roots)?
                .guide_markdown_paths(show_hidden, respect_gitignore, limit)?;
            let (paths, omitted) = listed_paths(scan.paths);
            (paths, scan.entry_limit, scan.incomplete || omitted)
        }
        SourceBackend::Zip(source) => (source.markdown_paths(show_hidden), None, false),
    };
    Ok(MarkdownListing::Guide {
        documents: document_refs(paths, source_id),
        entry_limit,
        incomplete,
    })
}

#[tauri::command(async)]
pub async fn list_source_markdown_documents(
    source_id: String,
    show_hidden_files: bool,
    respect_gitignore: bool,
    reading_guide: Option<bool>,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<MarkdownListing, String> {
    let roots = roots.inner().clone();
    let registry = registry.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let backend = registry.get(&source_id)?;
        if reading_guide == Some(true) {
            return reading_guide_listing(
                &backend,
                &source_id,
                show_hidden_files,
                respect_gitignore,
                &roots,
                MAX_ARCHIVE_ENTRIES,
            );
        }
        source_markdown_documents(
            &backend,
            &source_id,
            show_hidden_files,
            respect_gitignore,
            &roots,
        )
        .map(MarkdownListing::Documents)
    })
    .await
    .map_err(|error| format!("Markdown一覧の取得に失敗しました: {error}"))?
}

pub(super) fn read_source_text_with_limit(
    backend: &SourceBackend,
    path: &str,
    roots: &AllowedRoots,
    zip_archive: Option<&mut zip::ZipArchive<File>>,
    max_bytes: u64,
) -> Result<Option<String>, String> {
    match backend {
        SourceBackend::Native(source) => {
            let (mut file, final_path) = open_native_source_file(source, path, roots)?;
            if !crate::commands::has_markdown_extension(&final_path) {
                return Err("Markdown文書が現在のソース範囲外です".to_string());
            }
            if file
                .metadata()
                .map_err(|error| format!("ファイル情報を取得できませんでした: {error}"))?
                .len()
                > max_bytes
            {
                return Ok(None);
            }
            let mut raw = String::new();
            file.by_ref()
                .take(max_bytes + 1)
                .read_to_string(&mut raw)
                .map_err(|error| format!("ファイル読み込みエラー: {error}"))?;
            if raw.len() as u64 > max_bytes {
                return Ok(None);
            }
            Ok(Some(raw))
        }
        SourceBackend::Zip(source) => {
            let archive =
                zip_archive.ok_or_else(|| "ZIP検索用アーカイブが開かれていません".to_string())?;
            if source
                .uncompressed_size(path)
                .is_some_and(|size| size > max_bytes)
            {
                return Ok(None);
            }
            let bytes = read_zip_entry_from_archive(source, path, max_bytes, archive)?;
            String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "ZIP内のMarkdownはUTF-8で保存してください".to_string())
        }
    }
}

pub(super) fn read_source_text(
    backend: &SourceBackend,
    path: &str,
    roots: &AllowedRoots,
    zip_archive: Option<&mut zip::ZipArchive<File>>,
) -> Result<String, String> {
    read_source_text_with_limit(backend, path, roots, zip_archive, MAX_MARKDOWN_BYTES)?
        .ok_or_else(|| "Markdownファイルは10MiB以下にしてください".to_string())
}

#[cfg(test)]
mod tests;
