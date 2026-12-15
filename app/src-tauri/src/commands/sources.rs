//! Document source registration and the shared native/ZIP identity model.
mod archive;
pub mod documents;
pub mod link_index;
mod links;
pub mod metadata;
pub mod paths;
pub mod preview;
pub mod search;
#[cfg(test)]
mod test_helpers;
pub mod validation;

use self::archive::{build_zip_source, ZipSource};
use self::documents::collect_source_markdown_paths;
use self::paths::{ensure_native_source_path, normalize_virtual_path};
use crate::commands::file::{
    directory_scan::RegisteredDirectory, normalize_path_for_frontend, AllowedRoots,
};
pub use link_index::{get_source_link_context, LinkContextResponse, LinkIndexState};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::State;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRef {
    pub source_id: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceCapabilities {
    pub watch: &'static str,
    pub external_editor: bool,
    pub respect_gitignore: bool,
    pub full_text_search: bool,
    pub wiki_links: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSourceInfo {
    pub id: String,
    pub kind: &'static str,
    pub label: String,
    pub native_path: String,
    pub generation: u64,
    pub capabilities: SourceCapabilities,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceEntry {
    pub name: String,
    pub path: String,
    pub document: DocumentRef,
    pub is_dir: bool,
    pub is_hidden: bool,
    pub children: Option<Vec<SourceEntry>>,
}

#[derive(Clone, Debug)]
pub struct NativeSource {
    root: PathBuf,
    directory: Option<RegisteredDirectory>,
}

impl NativeSource {
    fn new(root: PathBuf, roots: &AllowedRoots) -> Self {
        // Opening a known file is independent of permission to identify and
        // enumerate its parent. An unavailable identity disables scans only.
        let directory = RegisteredDirectory::capture(&root, roots).ok();
        Self { root, directory }
    }

    fn scan_directory(&self) -> Result<&RegisteredDirectory, String> {
        self.directory
            .as_ref()
            .ok_or_else(|| "文書ソースのフォルダーを識別できません".into())
    }

    fn same_registration(&self, other: &Self) -> bool {
        self.root == other.root
            && match (&self.directory, &other.directory) {
                (Some(existing), Some(opened)) => existing.same_as(opened),
                (None, None) => true,
                _ => false,
            }
    }

    #[cfg(test)]
    fn from_fixture(path: &Path, roots: &AllowedRoots) -> Self {
        let root = roots.resolve(&path.to_string_lossy()).unwrap();
        Self::new(root, roots)
    }
}

const MAX_ARCHIVE_ENTRIES: usize = 10_000;

const MAX_SEARCH_TOTAL_BYTES: usize = 100 * 1024 * 1024;
const MAX_SEARCH_TOTAL_COMPRESSED_BYTES: u64 = 100 * 1024 * 1024;

#[derive(Clone, Debug)]
pub enum SourceBackend {
    Native(NativeSource),
    Zip(ZipSource),
}

impl SourceBackend {
    fn native_path(&self) -> &Path {
        match self {
            Self::Native(source) => &source.root,
            Self::Zip(source) => &source.archive_path,
        }
    }

    fn capabilities(&self) -> SourceCapabilities {
        match self {
            Self::Native(_) => SourceCapabilities {
                watch: "entries",
                external_editor: true,
                respect_gitignore: true,
                full_text_search: true,
                wiki_links: true,
            },
            Self::Zip(_) => SourceCapabilities {
                watch: "container",
                external_editor: false,
                respect_gitignore: false,
                full_text_search: true,
                wiki_links: true,
            },
        }
    }

    fn kind(&self) -> &'static str {
        match self {
            Self::Native(_) => "native",
            Self::Zip(_) => "zip",
        }
    }

    fn label(&self) -> String {
        self.native_path()
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| self.native_path().to_string_lossy().into_owned())
    }
}

#[derive(Default)]
struct RegistryInner {
    next_id: u64,
    sources: HashMap<String, SourceRecord>,
}

#[derive(Clone)]
struct SourceRecord {
    backend: Arc<SourceBackend>,
    generation: u64,
}

#[derive(Clone, Default)]
pub struct SourceRegistry(Arc<Mutex<RegistryInner>>);

impl SourceRegistry {
    pub(crate) fn history_document_path(
        &self,
        document: &DocumentRef,
        roots: &AllowedRoots,
    ) -> Result<PathBuf, String> {
        let backend = self.get(&document.source_id)?;
        match backend.as_ref() {
            SourceBackend::Native(source) => {
                let relative = normalize_virtual_path(&document.path)?;
                let path = source.root.join(relative);
                ensure_native_source_path(source, &path)?;
                let (opened, metadata) = roots
                    .inspect_allowed_path_without_links(&path)
                    .map_err(|_| "Git history requires a document inside the approved source without following filesystem links")?
                    .ok_or("Document not found")?;
                if !metadata.is_file() {
                    return Err("Git history requires a regular document".into());
                }
                ensure_native_source_path(source, &opened)?;
                Ok(opened)
            }
            SourceBackend::Zip(_) => Err("Git history requires a native document".to_string()),
        }
    }
    pub fn new() -> Self {
        Self::default()
    }

    fn register_native(
        &self,
        root: PathBuf,
        roots: &AllowedRoots,
    ) -> Result<DocumentSourceInfo, String> {
        let source = NativeSource::new(root, roots);
        let mut registry = self
            .0
            .lock()
            .map_err(|_| "ドキュメントソースのロックに失敗しました".to_string())?;
        if let Some((id, record)) = registry.sources.iter().find(|(_, record)| {
            matches!(record.backend.as_ref(), SourceBackend::Native(existing)
                if existing.same_registration(&source))
        }) {
            return Ok(source_info(id, &record.backend, record.generation));
        }
        registry.next_id += 1;
        let id = format!("source-{}", registry.next_id);
        let backend = Arc::new(SourceBackend::Native(source));
        let info = source_info(&id, &backend, 0);
        registry.sources.insert(
            id,
            SourceRecord {
                backend,
                generation: 0,
            },
        );
        Ok(info)
    }

    fn register_zip(&self, source: ZipSource) -> Result<DocumentSourceInfo, String> {
        let mut registry = self
            .0
            .lock()
            .map_err(|_| "ドキュメントソースのロックに失敗しました".to_string())?;
        if let Some(id) = registry.sources.iter().find_map(|(id, record)| {
            matches!(record.backend.as_ref(), SourceBackend::Zip(existing) if existing.archive_path == source.archive_path)
                .then(|| id.clone())
        }) {
            let current_generation = registry
                .sources
                .get(&id)
                .map(|record| record.generation)
                .unwrap_or_default();
            let backend = Arc::new(SourceBackend::Zip(source));
            let generation = current_generation.saturating_add(1);
            let info = source_info(&id, &backend, generation);
            registry.sources.insert(
                id,
                SourceRecord {
                    backend,
                    generation,
                },
            );
            return Ok(info);
        }
        registry.next_id += 1;
        let id = format!("source-{}", registry.next_id);
        let backend = Arc::new(SourceBackend::Zip(source));
        let info = source_info(&id, &backend, 0);
        registry.sources.insert(
            id,
            SourceRecord {
                backend,
                generation: 0,
            },
        );
        Ok(info)
    }

    fn get(&self, id: &str) -> Result<Arc<SourceBackend>, String> {
        self.get_with_generation(id).map(|(backend, _)| backend)
    }

    fn get_with_generation(&self, id: &str) -> Result<(Arc<SourceBackend>, u64), String> {
        self.0
            .lock()
            .map_err(|_| "ドキュメントソースのロックに失敗しました".to_string())?
            .sources
            .get(id)
            .map(|record| (record.backend.clone(), record.generation))
            .ok_or_else(|| "ドキュメントソースが見つかりません".to_string())
    }

    fn remove(&self, id: &str) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "ドキュメントソースのロックに失敗しました".to_string())?
            .sources
            .remove(id);
        Ok(())
    }

    fn replace_zip(&self, id: &str, source: ZipSource) -> Result<DocumentSourceInfo, String> {
        let mut registry = self
            .0
            .lock()
            .map_err(|_| "ドキュメントソースのロックに失敗しました".to_string())?;
        let current = registry
            .sources
            .get(id)
            .ok_or_else(|| "ドキュメントソースが見つかりません".to_string())?;
        if !matches!(current.backend.as_ref(), SourceBackend::Zip(existing) if existing.archive_path == source.archive_path)
        {
            return Err("ZIPソースの再読込対象が一致しません".to_string());
        }
        let backend = Arc::new(SourceBackend::Zip(source));
        let generation = current.generation.saturating_add(1);
        let info = source_info(id, &backend, generation);
        registry.sources.insert(
            id.to_string(),
            SourceRecord {
                backend,
                generation,
            },
        );
        Ok(info)
    }
}

fn source_info(id: &str, backend: &SourceBackend, generation: u64) -> DocumentSourceInfo {
    DocumentSourceInfo {
        id: id.to_string(),
        kind: backend.kind(),
        label: backend.label(),
        native_path: normalize_path_for_frontend(backend.native_path()),
        generation,
        capabilities: backend.capabilities(),
    }
}

#[tauri::command(async)]
pub fn register_native_source(
    root_path: String,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<DocumentSourceInfo, String> {
    let (root, _) = roots
        .inspect_allowed_path(&root_path)?
        .filter(|(_, metadata)| metadata.is_dir())
        .ok_or_else(|| "フォルダーを指定してください".to_string())?;
    registry.register_native(root, &roots)
}

#[tauri::command(async)]
pub fn register_native_document_source(
    path: String,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<(DocumentSourceInfo, DocumentRef), String> {
    let (file, _) = roots
        .inspect_allowed_path(&path)?
        .filter(|(_, metadata)| metadata.is_file())
        .ok_or_else(|| "ファイルを指定してください".to_string())?;
    let root = file
        .parent()
        .ok_or_else(|| "親フォルダーを特定できません".to_string())?
        .to_path_buf();
    let info = registry.register_native(root, &roots)?;
    let entry = file
        .file_name()
        .ok_or_else(|| "ファイル名を特定できません".to_string())?
        .to_string_lossy()
        .into_owned();
    Ok((
        info.clone(),
        DocumentRef {
            source_id: info.id,
            path: entry,
        },
    ))
}

#[tauri::command(async)]
pub fn register_zip_source(
    archive_path: String,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<DocumentSourceInfo, String> {
    let canonical = roots.resolve(&archive_path)?;
    if !canonical
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zip"))
    {
        return Err("ZIPファイル（.zip）を指定してください".to_string());
    }
    let source = build_zip_source(canonical, &roots)?;
    registry.register_zip(source)
}

#[tauri::command(async)]
pub fn reload_zip_source(
    source_id: String,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<DocumentSourceInfo, String> {
    let backend = registry.get(&source_id)?;
    let archive_path = match backend.as_ref() {
        SourceBackend::Zip(source) => source.archive_path.clone(),
        SourceBackend::Native(_) => return Err("ZIPソースではありません".to_string()),
    };
    let source = build_zip_source(archive_path, &roots)?;
    registry.replace_zip(&source_id, source)
}

#[tauri::command(async)]
pub fn unregister_source(
    source_id: String,
    registry: State<'_, SourceRegistry>,
) -> Result<(), String> {
    registry.remove(&source_id)
}

#[tauri::command(async)]
pub fn resolve_source_wiki_links(
    document: DocumentRef,
    targets: Vec<String>,
    respect_gitignore: bool,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
    indexes: State<'_, super::wiki::WikiIndexState>,
) -> Result<HashMap<String, Option<DocumentRef>>, String> {
    let targets = super::wiki::validate_targets(targets)?;
    let backend = registry.get(&document.source_id)?;
    let files = match backend.as_ref() {
        SourceBackend::Native(source) => indexes.get_or_build(
            &source.root,
            source.scan_directory()?,
            respect_gitignore,
            &roots,
        )?,
        SourceBackend::Zip(_) => collect_source_markdown_paths(&backend, true, false, &roots)?,
    };
    let current_dir = super::wiki::parent_components_lower(&document.path);
    Ok(super::wiki::resolve_targets(targets, &files, &current_dir)?
        .into_iter()
        .map(|(target, resolved)| {
            (
                target,
                resolved.map(|path| DocumentRef {
                    source_id: document.source_id.clone(),
                    path,
                }),
            )
        })
        .collect())
}

#[cfg(test)]
mod tests;
