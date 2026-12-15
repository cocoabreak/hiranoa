//! ZIP indexing and bounded reads. Both previews and full reads verify the entry before decoding.
mod directory;
use self::directory::preflight_zip_directory;
use super::paths::{is_hidden_virtual_path, is_markdown_virtual_path, normalize_virtual_path};
use super::{DocumentRef, SourceEntry, MAX_ARCHIVE_ENTRIES};
use crate::commands::file::AllowedRoots;
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

const MAX_ARCHIVE_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_ARCHIVE_TOTAL_SIZE: u64 = 1024 * 1024 * 1024;
const MAX_COMPRESSION_RATIO: u64 = 1_000;
pub(super) const MAX_VIRTUAL_PATH_BYTES: usize = 4 * 1024;
const MAX_VIRTUAL_PATH_COMPONENTS: usize = 256;
const MAX_SYNTHETIC_DIRECTORIES: usize = 10_000;
const MAX_ARCHIVE_PATH_BYTES: usize = 16 * 1024 * 1024;
const MAX_ARCHIVE_ANCESTOR_BYTES: usize = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ZipEntryKind {
    File,
    Directory,
}

#[derive(Clone, Debug)]
struct ZipIndexEntry {
    archive_index: usize,
    kind: ZipEntryKind,
    compressed_size: u64,
    uncompressed_size: u64,
    compression: zip::CompressionMethod,
}

#[derive(Clone, Debug)]
pub struct ZipSource {
    pub(super) archive_path: PathBuf,
    entries: HashMap<String, ZipIndexEntry>,
    visible_directories: HashSet<String>,
    archive: Arc<Mutex<zip::ZipArchive<File>>>,
}

fn open_verified_zip(
    archive_path: &Path,
    roots: &AllowedRoots,
) -> Result<zip::ZipArchive<File>, String> {
    let (mut file, verified) = crate::commands::file::trusted_paths::open_allowed_file(
        roots,
        &archive_path.to_string_lossy(),
    )?;
    if verified != archive_path {
        return Err("ZIPファイルのパスが変更されました".to_string());
    }
    let file_size = file
        .metadata()
        .map_err(|error| format!("ZIPファイル情報の取得に失敗しました: {error}"))?
        .len();
    if file_size > MAX_ARCHIVE_BYTES {
        return Err("ZIPファイルは1GiB以下にしてください".to_string());
    }
    preflight_zip_directory(&mut file, file_size)?;
    zip::ZipArchive::new(file).map_err(|error| format!("ZIPファイルを開けませんでした: {error}"))
}

fn validate_zip_virtual_path(path: &str) -> Result<(), String> {
    if path.len() > MAX_VIRTUAL_PATH_BYTES {
        return Err("ZIP内のパスが長すぎます".to_string());
    }
    if path.split('/').count() > MAX_VIRTUAL_PATH_COMPONENTS {
        return Err("ZIP内のパス階層が深すぎます".to_string());
    }
    Ok(())
}

fn virtual_ancestors(path: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut current = path.rsplit_once('/').map(|(parent, _)| parent);
    while let Some(directory) = current {
        result.push(directory.to_string());
        current = directory.rsplit_once('/').map(|(parent, _)| parent);
    }
    result
}

fn virtual_ancestor_bytes(path: &str) -> Option<usize> {
    path.bytes()
        .enumerate()
        .filter(|(_, byte)| *byte == b'/')
        .try_fold(0usize, |total, (index, _)| total.checked_add(index))
}

fn register_case_identity(
    path: &str,
    case_folded: &mut HashMap<String, String>,
) -> Result<(), String> {
    let folded = path.to_lowercase();
    if let Some(existing) = case_folded.get(&folded) {
        if existing != path {
            return Err(format!(
                "ZIP内に大文字小文字だけ異なる曖昧なパスがあります: {existing} / {path}"
            ));
        }
    } else {
        case_folded.insert(folded, path.to_string());
    }
    Ok(())
}

pub(super) fn build_zip_source(
    archive_path: PathBuf,
    roots: &AllowedRoots,
) -> Result<ZipSource, String> {
    let mut archive = open_verified_zip(&archive_path, roots)?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(format!(
            "ZIP内のエントリ数は{}件以下にしてください",
            MAX_ARCHIVE_ENTRIES
        ));
    }
    if archive
        .has_overlapping_files()
        .map_err(|error| format!("ZIP内のデータ範囲を検証できませんでした: {error}"))?
    {
        return Err("ZIP内で複数エントリが同じ圧縮データ範囲を参照しています".to_string());
    }

    let mut entries = HashMap::new();
    let mut case_folded = HashMap::new();
    let mut physical_paths = HashSet::new();
    let mut indexed_files = HashSet::new();
    let mut indexed_directories = HashSet::new();
    let mut visible_directories = HashSet::new();
    let mut total_size = 0u64;
    let mut total_compressed_size = 0u64;
    let mut total_path_bytes = 0usize;
    let mut total_ancestor_bytes = 0usize;
    for archive_index in 0..archive.len() {
        let file = archive
            .by_index(archive_index)
            .map_err(|error| format!("ZIPエントリを読み取れませんでした: {error}"))?;
        if file.encrypted() {
            return Err("暗号化ZIPには対応していません".to_string());
        }
        if file.is_symlink() {
            return Err("ZIP内のシンボリックリンクには対応していません".to_string());
        }
        if !matches!(
            file.compression(),
            zip::CompressionMethod::Stored
                | zip::CompressionMethod::Deflated
                | zip::CompressionMethod::Deflate64
        ) {
            return Err(format!(
                "ZIP内に未対応の圧縮方式があります: {:?}",
                file.compression()
            ));
        }
        let enclosed = file
            .enclosed_name()
            .ok_or_else(|| "ZIP内に安全でないパスがあります".to_string())?;
        let raw_path = enclosed.to_string_lossy().replace('\\', "/");
        let path = normalize_virtual_path(raw_path.trim_end_matches('/'))?;
        if path.is_empty() {
            continue;
        }
        validate_zip_virtual_path(&path)?;
        total_path_bytes = total_path_bytes
            .checked_add(path.len())
            .ok_or_else(|| "ZIP内のパス合計が大きすぎます".to_string())?;
        total_ancestor_bytes = total_ancestor_bytes
            .checked_add(
                virtual_ancestor_bytes(&path)
                    .ok_or_else(|| "ZIP内のフォルダーパス合計が大きすぎます".to_string())?,
            )
            .ok_or_else(|| "ZIP内のフォルダーパス合計が大きすぎます".to_string())?;
        if total_path_bytes > MAX_ARCHIVE_PATH_BYTES
            || total_ancestor_bytes > MAX_ARCHIVE_ANCESTOR_BYTES
        {
            return Err("ZIP内のパスまたはフォルダー階層の合計が大きすぎます".to_string());
        }
        if !physical_paths.insert(path.clone()) {
            return Err(format!("ZIP内に重複するパスがあります: {path}"));
        }
        register_case_identity(&path, &mut case_folded)?;
        let kind = if file.is_dir() {
            ZipEntryKind::Directory
        } else {
            ZipEntryKind::File
        };
        match kind {
            ZipEntryKind::File => {
                if indexed_directories.contains(&path) {
                    return Err(format!(
                        "ZIP内でファイルとフォルダーのパスが衝突しています: {path}"
                    ));
                }
                indexed_files.insert(path.clone());
            }
            ZipEntryKind::Directory => {
                if indexed_files.contains(&path) {
                    return Err(format!(
                        "ZIP内でファイルとフォルダーのパスが衝突しています: {path}"
                    ));
                }
                indexed_directories.insert(path.clone());
            }
        }
        let ancestors = virtual_ancestors(&path);
        for directory in &ancestors {
            register_case_identity(directory, &mut case_folded)?;
            if indexed_files.contains(directory) {
                return Err(format!(
                    "ZIP内でファイルとフォルダーのパスが衝突しています: {directory}"
                ));
            }
            indexed_directories.insert(directory.clone());
        }
        if indexed_directories.len() > MAX_SYNTHETIC_DIRECTORIES {
            return Err("ZIP内のフォルダー数が多すぎます".to_string());
        }
        total_size = total_size
            .checked_add(file.size())
            .ok_or_else(|| "ZIPの展開後サイズが大きすぎます".to_string())?;
        if total_size > MAX_ARCHIVE_TOTAL_SIZE {
            return Err("ZIPの展開後合計サイズは1GiB以下にしてください".to_string());
        }
        total_compressed_size = total_compressed_size
            .checked_add(file.compressed_size())
            .ok_or_else(|| "ZIPの圧縮データ合計が大きすぎます".to_string())?;
        if total_compressed_size > MAX_ARCHIVE_BYTES {
            return Err("ZIPの圧縮データ合計は1GiB以下にしてください".to_string());
        }
        if file.size() > 0
            && (file.compressed_size() == 0
                || file.size() / file.compressed_size().max(1) > MAX_COMPRESSION_RATIO)
        {
            return Err(format!("ZIP内の圧縮率が高すぎます: {path}"));
        }
        entries.insert(
            path.clone(),
            ZipIndexEntry {
                archive_index,
                kind,
                compressed_size: file.compressed_size(),
                uncompressed_size: file.size(),
                compression: file.compression(),
            },
        );
        if is_markdown_virtual_path(&path) {
            visible_directories.extend(ancestors);
        }
    }

    // ZIPはディレクトリエントリを省略できるため、Markdownの祖先を仮想ディレクトリとして合成する。
    for directory in &visible_directories {
        entries.entry(directory.clone()).or_insert(ZipIndexEntry {
            archive_index: usize::MAX,
            kind: ZipEntryKind::Directory,
            compressed_size: 0,
            uncompressed_size: 0,
            compression: zip::CompressionMethod::Stored,
        });
    }

    Ok(ZipSource {
        archive_path,
        entries,
        visible_directories,
        archive: Arc::new(Mutex::new(archive)),
    })
}

pub(super) fn list_zip_entries(source: &ZipSource, document: &DocumentRef) -> Vec<SourceEntry> {
    let prefix = if document.path.is_empty() {
        String::new()
    } else {
        format!("{}/", document.path)
    };
    let mut result = Vec::new();
    for (path, entry) in &source.entries {
        let Some(remainder) = path.strip_prefix(&prefix) else {
            continue;
        };
        if remainder.is_empty() || remainder.contains('/') {
            continue;
        }
        let visible = match entry.kind {
            ZipEntryKind::Directory => source.visible_directories.contains(path),
            ZipEntryKind::File => is_markdown_virtual_path(path),
        };
        if !visible {
            continue;
        }
        result.push(SourceEntry {
            name: remainder.to_string(),
            path: path.clone(),
            document: DocumentRef {
                source_id: document.source_id.clone(),
                path: path.clone(),
            },
            is_dir: entry.kind == ZipEntryKind::Directory,
            is_hidden: remainder.starts_with('.'),
            children: None,
        });
    }
    result.sort_by(|left, right| match (left.is_dir, right.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
    });
    result
}

pub(super) fn read_zip_entry(
    source: &ZipSource,
    path: &str,
    limit: u64,
    _roots: &AllowedRoots,
) -> Result<Vec<u8>, String> {
    let mut archive = source.lock_archive()?;
    read_zip_entry_from_archive(source, path, limit, &mut archive)
}

pub(super) fn read_zip_entry_from_archive(
    source: &ZipSource,
    path: &str,
    limit: u64,
    archive: &mut zip::ZipArchive<File>,
) -> Result<Vec<u8>, String> {
    let entry = source
        .entries
        .get(path)
        .filter(|entry| entry.kind == ZipEntryKind::File)
        .ok_or_else(|| "ZIP内のファイルが見つかりません".to_string())?;
    if entry.uncompressed_size > limit {
        return Err("ZIP内のファイルがサイズ上限を超えています".to_string());
    }
    let file = verified_entry(archive, entry, path)?;
    let mut bytes = Vec::new();
    let read_limit = entry.uncompressed_size.min(limit).saturating_add(1);
    file.take(read_limit)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("ZIPエントリを展開できませんでした: {error}"))?;
    if bytes.len() as u64 > limit {
        return Err("ZIP内のファイルがサイズ上限を超えています".to_string());
    }
    if bytes.len() as u64 != entry.uncompressed_size {
        return Err("ZIPエントリの実際の展開サイズが宣言値と一致しません".to_string());
    }
    Ok(bytes)
}

// Keep preview and full reads on the same identity and compression checks.
fn verified_entry<'a>(
    archive: &'a mut zip::ZipArchive<File>,
    entry: &ZipIndexEntry,
    path: &str,
) -> Result<impl Read + 'a, String> {
    let file = archive
        .by_index(entry.archive_index)
        .map_err(|error| format!("ZIPエントリを読み取れませんでした: {error}"))?;
    if file.encrypted() || file.is_symlink() {
        return Err("ZIPエントリの安全性が登録時から変化しました".to_string());
    }
    if file.compression() != entry.compression
        || file.compressed_size() != entry.compressed_size
        || file.size() != entry.uncompressed_size
        || !matches!(
            file.compression(),
            zip::CompressionMethod::Stored
                | zip::CompressionMethod::Deflated
                | zip::CompressionMethod::Deflate64
        )
    {
        return Err("ZIPエントリのサイズまたは圧縮方式が登録時から変化しました".to_string());
    }
    let actual_path = file
        .enclosed_name()
        .ok_or_else(|| "ZIP内に安全でないパスがあります".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    let actual_path = normalize_virtual_path(actual_path.trim_end_matches('/'))?;
    if actual_path != path {
        return Err("ZIPエントリが登録時から変更されました".to_string());
    }
    if file.size() > 0
        && (file.compressed_size() == 0
            || file.size() / file.compressed_size().max(1) > MAX_COMPRESSION_RATIO)
    {
        return Err("ZIP内のファイルがサイズ上限を超えています".to_string());
    }
    Ok(file)
}

impl ZipSource {
    pub(super) fn entry_kind(&self, path: &str) -> Option<ZipEntryKind> {
        self.entries.get(path).map(|e| e.kind)
    }

    pub(super) fn compressed_size(&self, path: &str) -> u64 {
        self.entries
            .get(path)
            .map_or(0, |entry| entry.compressed_size)
    }

    pub(super) fn uncompressed_size(&self, path: &str) -> Option<u64> {
        self.entries.get(path).map(|entry| entry.uncompressed_size)
    }

    pub(super) fn markdown_paths(&self, show_hidden_files: bool) -> Vec<String> {
        self.entries
            .iter()
            .filter(|(path, entry)| {
                entry.kind == ZipEntryKind::File
                    && is_markdown_virtual_path(path)
                    && (show_hidden_files || !is_hidden_virtual_path(path))
            })
            .map(|(path, _)| path.clone())
            .collect()
    }

    pub(super) fn lock_archive(&self) -> Result<MutexGuard<'_, zip::ZipArchive<File>>, String> {
        self.archive
            .lock()
            .map_err(|_| "ZIPアーカイブのロックに失敗しました".to_string())
    }

    pub(super) fn read_prefix(
        &self,
        path: &str,
        limit: u64,
    ) -> Result<Option<(Vec<u8>, u64)>, String> {
        let Some(entry) = self
            .entries
            .get(path)
            .filter(|e| e.kind == ZipEntryKind::File)
        else {
            return Ok(None);
        };
        let mut archive = self.lock_archive()?;
        let file = verified_entry(&mut archive, entry, path)?;
        let byte_size = entry.uncompressed_size;
        let mut bytes = Vec::with_capacity(limit as usize + 1);
        file.take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("ZIPプレビューを展開できませんでした: {error}"))?;
        if byte_size <= limit && bytes.len() as u64 != byte_size {
            return Err("ZIPエントリの実際の展開サイズが宣言値と一致しません".to_string());
        }
        Ok(Some((bytes, byte_size)))
    }
}

#[cfg(test)]
mod tests;
