//! Virtual path resolution and native handle checks shared by readers and links.
use super::archive::ZipEntryKind;
use super::{DocumentRef, NativeSource, SourceBackend, SourceRegistry};
use crate::commands::{
    file::{trusted_paths::open_allowed_file, AllowedRoots},
    window::MAIN_WINDOW_LABEL,
};
use std::{
    fs::File,
    path::{Component, Path, PathBuf},
};
use tauri::{State, WebviewWindow};

pub fn normalize_virtual_path(path: &str) -> Result<String, String> {
    if path.contains('\0')
        || path.contains('\\')
        || path.starts_with('/')
        || path.as_bytes().get(1).is_some_and(|byte| *byte == b':')
    {
        return Err("無効なソース内パスです".to_string());
    }
    let mut normalized = Vec::new();
    for component in Path::new(path).components() {
        match component {
            Component::Normal(value) => normalized.push(value.to_string_lossy().into_owned()),
            Component::CurDir => {}
            Component::ParentDir => {
                if normalized.pop().is_none() {
                    return Err("ソースのルート外へ移動できません".to_string());
                }
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err("絶対パスはソース内パスに使用できません".to_string());
            }
        }
    }
    Ok(normalized.join("/"))
}

pub(super) fn resolve_native_path(
    source: &NativeSource,
    virtual_path: &str,
    roots: &AllowedRoots,
) -> Result<PathBuf, String> {
    let relative = normalize_virtual_path(virtual_path)?;
    let candidate = if relative.is_empty() {
        source.root.clone()
    } else {
        source.root.join(relative)
    };
    let resolved = roots.resolve(&candidate.to_string_lossy())?;
    ensure_native_source_path(source, &resolved)?;
    Ok(resolved)
}

pub(super) fn ensure_native_source_path(source: &NativeSource, path: &Path) -> Result<(), String> {
    if path.starts_with(&source.root) {
        Ok(())
    } else {
        Err("ソースのルート外へ移動できません".to_string())
    }
}

pub(super) fn open_native_source_file(
    source: &NativeSource,
    virtual_path: &str,
    roots: &AllowedRoots,
) -> Result<(File, PathBuf), String> {
    open_native_source_file_with(source, virtual_path, roots, open_allowed_file)
}

fn open_native_source_file_with(
    source: &NativeSource,
    virtual_path: &str,
    roots: &AllowedRoots,
    open: impl FnOnce(&AllowedRoots, &str) -> Result<(File, PathBuf), String>,
) -> Result<(File, PathBuf), String> {
    let path = resolve_native_path(source, virtual_path, roots)?;
    let (file, final_path) = open(roots, &path.to_string_lossy())?;
    // The final path belongs to the handle that callers will read from.
    ensure_native_source_path(source, &final_path)?;
    Ok((file, final_path))
}

/// Resolve directories only; missing index files are handled by the existing readers.
pub(super) fn resolve_directory_index(
    backend: &SourceBackend,
    path: &str,
    roots: &AllowedRoots,
) -> Result<String, String> {
    let relative = normalize_virtual_path(path)?;
    let is_directory = match backend {
        SourceBackend::Native(source) => {
            match roots.inspect_allowed_path(&source.root.join(&relative).to_string_lossy())? {
                Some((canonical, metadata)) if metadata.is_dir() => {
                    ensure_native_source_path(source, &canonical)?;
                    true
                }
                _ => false,
            }
        }
        SourceBackend::Zip(source) => {
            relative.is_empty() || (source.entry_kind(&relative) == Some(ZipEntryKind::Directory))
        }
    };
    if is_directory {
        let index = if relative.is_empty() {
            "index.md".to_string()
        } else {
            format!("{relative}/index.md")
        };
        if let SourceBackend::Native(source) = backend {
            if let Some((canonical, _)) =
                roots.inspect_allowed_path(&source.root.join(&index).to_string_lossy())?
            {
                ensure_native_source_path(source, &canonical)?;
            }
        }
        Ok(index)
    } else {
        Ok(relative)
    }
}

pub(super) fn is_markdown_link_candidate(
    backend: &SourceBackend,
    path: &str,
    raw_target: &str,
    roots: &AllowedRoots,
) -> bool {
    if is_markdown_virtual_path(path) {
        return true;
    }
    let is_file = match backend {
        SourceBackend::Native(source) => roots
            .inspect_allowed_path(&source.root.join(path).to_string_lossy())
            .is_ok_and(|result| result.is_some_and(|(_, metadata)| metadata.is_file())),
        SourceBackend::Zip(source) => source.entry_kind(path) == Some(ZipEntryKind::File),
    };
    !is_file
        && (Path::new(path).extension().is_none()
            || raw_target.ends_with('/')
            || raw_target.ends_with('\\'))
}

#[tauri::command(async)]
pub fn resolve_source_document_link(
    document: DocumentRef,
    window: WebviewWindow,
    roots: State<'_, AllowedRoots>,
    registry: State<'_, SourceRegistry>,
) -> Result<DocumentRef, String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("このウィンドウからは実行できません".to_string());
    }
    let backend = registry.get(&document.source_id)?;
    Ok(DocumentRef {
        path: resolve_directory_index(&backend, &document.path, &roots)?,
        ..document
    })
}

pub(super) fn is_markdown_virtual_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(crate::commands::is_markdown_extension)
}

pub(super) fn is_hidden_virtual_path(path: &str) -> bool {
    path.split('/').any(|component| component.starts_with('.'))
}

#[cfg(test)]
mod tests;
