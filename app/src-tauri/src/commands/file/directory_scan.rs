use super::ignore_rules::{open_rule_path, WalkRules};
use super::persistent_trust::{directory_identity, DirectoryIdentity};
#[cfg(unix)]
use super::trusted_paths::open_path_without_links;
use super::trusted_paths::{final_path_for_file, AllowedRoots};
use crate::commands::has_markdown_extension;
use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs::File;
use std::io;
use std::path::{Component, Path, PathBuf};

#[cfg(any(target_os = "linux", target_os = "macos"))]
mod unix;
#[cfg(windows)]
mod windows;

#[cfg(windows)]
use super::windows_open::{open_relative_direct, open_scan_directory};
#[cfg(any(target_os = "linux", target_os = "macos"))]
use unix::{open_relative_direct, DirectoryReader};
#[cfg(windows)]
use windows::DirectoryReader;

#[cfg(windows)]
const MAX_OPEN_DIRECTORIES: usize = 256;
#[cfg(unix)]
const MAX_OPEN_DIRECTORIES: usize = 32;
#[cfg(unix)]
static DIRECTORY_SCAN: std::sync::Mutex<()> = std::sync::Mutex::new(());
const ROOT_CHANGED: &str = "文書ソースのフォルダーが変更されました";

#[cfg(windows)]
type DirectoryHandle<'a> = &'a File;
#[cfg(unix)]
type DirectoryHandle<'a> = std::os::fd::BorrowedFd<'a>;

#[derive(Clone, Debug)]
pub(crate) struct RegisteredDirectory {
    identity: DirectoryIdentity,
}

impl RegisteredDirectory {
    pub(crate) fn capture(path: &Path, roots: &AllowedRoots) -> Result<Self, String> {
        let file = open_scan_root(path, roots, false)?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        let identity =
            directory_identity(&file, &metadata).ok_or("文書ソースのフォルダーを識別できません")?;
        Ok(Self { identity })
    }

    pub(crate) fn same_as(&self, other: &Self) -> bool {
        self.identity == other.identity
    }

    pub(crate) fn verify_current(&self, path: &Path, roots: &AllowedRoots) -> Result<(), String> {
        self.verify(path, roots, false).map(drop)
    }

    pub(crate) fn open_verified<'a>(
        &'a self,
        path: &'a Path,
        roots: &'a AllowedRoots,
    ) -> Result<VerifiedDirectory<'a>, String> {
        // Bound the combined number of Unix directory descriptors across scans.
        // Take the slot before opening a handle so waiting scans hold no descriptors.
        #[cfg(unix)]
        let slot = DIRECTORY_SCAN
            .lock()
            .map_err(|_| "文書の走査を開始できません")?;
        let handle = self.verify(path, roots, true)?;
        Ok(VerifiedDirectory {
            registered: self,
            path,
            roots,
            handle,
            #[cfg(unix)]
            _slot: slot,
        })
    }

    fn verify(
        &self,
        path: &Path,
        roots: &AllowedRoots,
        list_entries: bool,
    ) -> Result<File, String> {
        let file = open_scan_root(path, roots, list_entries)?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        if directory_identity(&file, &metadata).as_ref() != Some(&self.identity) {
            return Err(ROOT_CHANGED.into());
        }
        Ok(file)
    }
}

fn open_scan_root(path: &Path, roots: &AllowedRoots, list_entries: bool) -> Result<File, String> {
    roots.resolve_opened_path(path.to_owned())?;
    let requested = roots.share_checked_input(path.to_str().ok_or("無効なソースパスです")?)?;
    #[cfg(windows)]
    let file = open_scan_directory(&requested, list_entries);
    #[cfg(unix)]
    let file = {
        let _ = list_entries;
        open_path_without_links(&requested, true)
    };
    let file = file.map_err(|error| format!("{ROOT_CHANGED}: {error}"))?;
    if !file.metadata().is_ok_and(|metadata| metadata.is_dir())
        || final_path_for_file(&file)? != path
    {
        return Err(ROOT_CHANGED.into());
    }
    roots.resolve_opened_path(path.to_owned())?;
    Ok(file)
}

struct DirectoryEntry {
    name: OsString,
    kind: EntryKind,
    hidden: bool,
}

impl DirectoryEntry {
    fn path_component(&self) -> Option<&Path> {
        let name = Path::new(&self.name);
        let mut components = name.components();
        match (components.next(), components.next()) {
            (Some(Component::Normal(part)), None) if part == self.name => Some(name),
            _ => None,
        }
    }
}

/// Enumerates a bounded, already opened directory without reopening its path.
pub(crate) fn read_directory_names(handle: File, limit: usize) -> io::Result<Vec<OsString>> {
    let mut directory = DirectoryReader::new(handle)?;
    let mut names = Vec::new();
    while let Some(entry) = directory.next_entry()? {
        if entry.path_component().is_some() {
            if names.len() == limit {
                return Err(io::Error::other("Directory entry limit exceeded"));
            }
            names.push(entry.name);
        }
    }
    Ok(names)
}

/// Opens a relative path from a live directory without traversing links.
pub(crate) fn open_directory_child(
    directory: &File,
    relative: &Path,
    access: ChildAccess,
) -> io::Result<File> {
    #[cfg(unix)]
    let directory = std::os::fd::AsFd::as_fd(directory);
    open_below(directory, relative, access)
}

#[derive(Clone, Copy)]
pub(crate) enum ChildAccess {
    Read,
    Traverse,
    List,
}

enum EntryKind {
    Directory,
    File,
    Other,
}

#[derive(Clone, Copy)]
pub(crate) enum SubdirectoryErrors {
    Report,
    Skip,
}

fn open_below(
    directory: DirectoryHandle<'_>,
    relative: &Path,
    access: ChildAccess,
) -> io::Result<File> {
    let mut normalized = PathBuf::new();
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return Err(io::ErrorKind::InvalidInput.into());
        };
        #[cfg(windows)]
        if name
            .as_encoded_bytes()
            .iter()
            .any(|unit| matches!(unit, b':' | b'/' | b'\\' | 0))
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        normalized.push(name);
    }
    if normalized.as_os_str().is_empty() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    open_relative_direct(directory, &normalized, access)
}

pub(crate) struct VerifiedDirectory<'a> {
    registered: &'a RegisteredDirectory,
    path: &'a Path,
    roots: &'a AllowedRoots,
    handle: File,
    #[cfg(unix)]
    _slot: std::sync::MutexGuard<'static, ()>,
}

#[derive(Default)]
pub(crate) struct GuidePaths {
    pub paths: Vec<PathBuf>,
    pub entry_limit: Option<usize>,
    pub incomplete: bool,
}

struct GuideLimits {
    entries: usize,
    rule_loads: usize,
    path_bytes: usize,
}

impl GuideLimits {
    fn new(entries: usize) -> Self {
        Self {
            entries,
            // 幅優先で別の枝に移ると、祖先の規則を再度読み込むことがある。
            rule_loads: 10_000,
            path_bytes: 16 * 1024 * 1024,
        }
    }
}

impl VerifiedDirectory<'_> {
    pub(crate) fn guide_markdown_paths(
        self,
        show_hidden: bool,
        respect_gitignore: bool,
        limit: usize,
    ) -> Result<GuidePaths, String> {
        let result = scan_guide(
            self.path,
            self.handle,
            self.roots,
            show_hidden,
            respect_gitignore,
            GuideLimits::new(limit),
            open_below,
        )
        .map_err(|error| format!("Markdown一覧の走査に失敗しました: {error}"))?;
        self.registered.verify_current(self.path, self.roots)?;
        Ok(result)
    }

    pub(crate) fn markdown_paths(
        self,
        show_hidden: bool,
        respect_gitignore: bool,
        limit: usize,
        subdirectory_errors: SubdirectoryErrors,
    ) -> Result<(Vec<PathBuf>, bool), String> {
        let paths = scan(
            self.path,
            self.handle,
            self.roots,
            show_hidden,
            respect_gitignore,
            limit,
            subdirectory_errors,
        )
        .map_err(|error| format!("Markdown一覧の走査に失敗しました: {error}"))?;
        self.registered.verify_current(self.path, self.roots)?;
        Ok(paths)
    }
}

fn includes_entry(
    rules: &mut Option<WalkRules>,
    root_path: &Path,
    roots: &AllowedRoots,
    root_handle: DirectoryHandle<'_>,
    path: &Path,
    entry: &DirectoryEntry,
    show_hidden: bool,
) -> Option<bool> {
    let hidden = entry.hidden || entry.name.as_encoded_bytes().starts_with(b".");
    let Some(rules) = rules else {
        return Some(show_hidden || !hidden);
    };
    rules.includes(
        &root_path.join(path),
        matches!(entry.kind, EntryKind::Directory),
        hidden,
        show_hidden,
        |dir| dir.starts_with(root_path) || roots.resolve_opened_path(dir.to_owned()).is_ok(),
        |rule| match rule.strip_prefix(root_path) {
            Ok(relative) => open_below(root_handle, relative, ChildAccess::Read).ok(),
            Err(_) => open_rule_path(roots, rule),
        },
    )
}

// 読書案内では、同じ深さの列挙を終えてから次の階層へ進む。
// ハンドルを待ち行列に積まず、検証済みルートから順番に開く。
fn scan_guide(
    root_path: &Path,
    root: File,
    roots: &AllowedRoots,
    show_hidden: bool,
    respect_gitignore: bool,
    limits: GuideLimits,
    open_child: impl Fn(DirectoryHandle<'_>, &Path, ChildAccess) -> io::Result<File>,
) -> io::Result<GuidePaths> {
    let mut root = DirectoryReader::new(root)?;
    let mut pending = VecDeque::from([PathBuf::new()]);
    let mut rules = respect_gitignore.then(|| WalkRules::with_load_limit(limits.rule_loads));
    let mut remaining_bytes = limits.path_bytes;
    let mut result = GuidePaths::default();
    let mut visited = 1;
    while let Some(relative) = pending.pop_front() {
        let mut child = if relative.as_os_str().is_empty() {
            None
        } else {
            match open_child(root.handle(), &relative, ChildAccess::List)
                .and_then(DirectoryReader::new)
            {
                Ok(reader) => Some(reader),
                Err(_) => {
                    result.incomplete = true;
                    continue;
                }
            }
        };
        let depth = relative.components().count();
        loop {
            let entry = match child.as_mut().unwrap_or(&mut root).next_entry() {
                Ok(Some(entry)) => entry,
                Ok(None) => break,
                Err(_) if child.is_some() => {
                    result.incomplete = true;
                    break;
                }
                Err(error) => return Err(error),
            };
            let Some(name) = entry.path_component() else {
                continue;
            };
            let path = relative.join(name);
            let Some(included) = includes_entry(
                &mut rules,
                root_path,
                roots,
                root.handle(),
                &path,
                &entry,
                show_hidden,
            ) else {
                result.incomplete = true;
                return Ok(result);
            };
            if !included {
                continue;
            }
            if visited >= limits.entries {
                result.entry_limit = Some(limits.entries);
                return Ok(result);
            }
            visited += 1;
            let is_directory = match entry.kind {
                EntryKind::Directory if depth + 1 >= MAX_OPEN_DIRECTORIES => {
                    result.incomplete = true;
                    continue;
                }
                EntryKind::Directory => true,
                EntryKind::File if has_markdown_extension(&path) => false,
                _ => continue,
            };
            let Some(bytes) = remaining_bytes.checked_sub(path.as_os_str().len()) else {
                result.incomplete = true;
                return Ok(result);
            };
            remaining_bytes = bytes;
            if is_directory {
                pending.push_back(path);
            } else {
                result.paths.push(path);
            }
        }
    }
    Ok(result)
}

fn scan(
    root_path: &Path,
    root: File,
    roots: &AllowedRoots,
    show_hidden: bool,
    respect_gitignore: bool,
    limit: usize,
    subdirectory_errors: SubdirectoryErrors,
) -> io::Result<(Vec<PathBuf>, bool)> {
    let root = DirectoryReader::new(root)?;
    let mut pending = vec![(PathBuf::new(), root)];
    let mut rules = respect_gitignore.then(WalkRules::new);
    let mut paths = Vec::new();
    let mut visited = 1; // The previous walker counted the source root.
    let mut truncated = false;

    while let Some((relative, directory)) = pending.last_mut() {
        let entry = match directory.next_entry() {
            Ok(Some(entry)) => entry,
            Ok(None) => {
                pending.pop();
                continue;
            }
            Err(_)
                if !relative.as_os_str().is_empty()
                    && matches!(subdirectory_errors, SubdirectoryErrors::Skip) =>
            {
                truncated = true;
                pending.pop();
                continue;
            }
            Err(error) => return Err(error),
        };
        let Some(name) = entry.path_component() else {
            continue;
        };
        let (relative, directory) = pending.last().unwrap();
        let path = relative.join(name);
        if !includes_entry(
            &mut rules,
            root_path,
            roots,
            pending[0].1.handle(),
            &path,
            &entry,
            show_hidden,
        )
        .unwrap_or(false)
        {
            continue;
        }
        if visited >= limit {
            return Ok((paths, true));
        }
        visited += 1;
        match entry.kind {
            EntryKind::Directory => {
                if pending.len() >= MAX_OPEN_DIRECTORIES {
                    truncated = true;
                    continue;
                }
                match open_below(directory.handle(), name, ChildAccess::List)
                    .and_then(DirectoryReader::new)
                {
                    Ok(child) => pending.push((path, child)),
                    Err(error)
                        if error.kind() == io::ErrorKind::NotFound
                            || matches!(subdirectory_errors, SubdirectoryErrors::Skip) =>
                    {
                        truncated = true;
                    }
                    Err(error) => return Err(error),
                }
            }
            EntryKind::File if has_markdown_extension(&path) => paths.push(path),
            _ => {}
        }
    }
    Ok((paths, truncated))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn guide_skips_denied_subdirectories_but_keeps_root_and_sibling_documents() {
        let temp = tempfile::tempdir().unwrap();
        let roots = AllowedRoots::new();
        roots.register(&temp.path().to_string_lossy()).unwrap();
        let root = roots.resolve(&temp.path().to_string_lossy()).unwrap();
        for dir in ["denied", "sibling"] {
            fs::create_dir(root.join(dir)).unwrap();
            fs::write(root.join(dir).join("index.md"), "").unwrap();
        }
        fs::write(root.join("README.md"), "").unwrap();
        // テスト実行者の権限や ACL の変更に依存せず、子のアクセス拒否を再現する。
        let result = scan_guide(
            &root,
            open_scan_root(&root, &roots, true).unwrap(),
            &roots,
            false,
            false,
            GuideLimits::new(100),
            |parent, path, access| {
                if path == Path::new("denied") {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                open_below(parent, path, access)
            },
        )
        .unwrap();
        assert_eq!(
            result.paths,
            [
                PathBuf::from("README.md"),
                Path::new("sibling").join("index.md")
            ]
        );
        assert!(result.incomplete);
        assert_eq!(result.entry_limit, None);
    }

    #[test]
    fn guide_bounds_repeated_rule_loads_and_total_queued_and_returned_path_bytes() {
        let temp = tempfile::tempdir().unwrap();
        let roots = AllowedRoots::new();
        roots.register(&temp.path().to_string_lossy()).unwrap();
        let root = roots.resolve(&temp.path().to_string_lossy()).unwrap();
        for dir in ["a", "b"] {
            let folder = root.join(dir);
            fs::create_dir_all(folder.join("deep")).unwrap();
            fs::write(folder.join(".ignore"), "private.md\n").unwrap();
            fs::write(folder.join("deep/private.md"), "").unwrap();
            fs::write(folder.join("deep/start.md"), "").unwrap();
        }
        fs::write(root.join("README.md"), "").unwrap();
        let scan = |rule_loads, path_bytes| {
            scan_guide(
                &root,
                open_scan_root(&root, &roots, true).unwrap(),
                &roots,
                false,
                true,
                GuideLimits {
                    entries: 100,
                    rule_loads,
                    path_bytes,
                },
                open_below,
            )
            .unwrap()
        };
        // ルートと a、b の規則を読んだ後、最初の deep で親の再取得が必要。
        let short = scan(4, usize::MAX);
        assert!(short.incomplete);
        assert_eq!(short.entry_limit, None);
        assert_eq!(short.paths, [PathBuf::from("README.md")]);

        let bytes = "README.md".len() + 2 * ("a".len() + "a/deep".len() + "a/deep/start.md".len());
        let exact = scan(7, bytes);
        assert!(!exact.incomplete);
        assert_eq!(exact.paths.len(), 3);
        assert!(exact.paths.iter().all(|path| !path.ends_with("private.md")));
        let over = scan(7, bytes - 1);
        assert!(over.incomplete);
        assert_eq!(over.entry_limit, None);
        assert_eq!(over.paths.len(), 2);
    }

    #[test]
    fn enumeration_keeps_using_the_verified_directory_after_its_path_changes() {
        let temp = tempfile::tempdir().unwrap();
        let location = temp.path().join("notes");
        fs::create_dir_all(location.join("child")).unwrap();
        fs::create_dir_all(location.join(".git/info")).unwrap();
        fs::write(location.join(".git/info/exclude"), "skipped.md\n").unwrap();
        fs::write(location.join("child/original.md"), "# Original").unwrap();
        fs::write(location.join("child/skipped.md"), "# Excluded").unwrap();
        let roots = AllowedRoots::new();
        roots.register(&location.to_string_lossy()).unwrap();
        let root = roots.resolve(&location.to_string_lossy()).unwrap();
        let directory = RegisteredDirectory::capture(&root, &roots).unwrap();
        let verified = directory.open_verified(&root, &roots).unwrap();
        let guide_handle = directory.verify(&root, &roots, true).unwrap();

        fs::rename(&location, temp.path().join("previous")).unwrap();
        fs::create_dir_all(location.join("child")).unwrap();
        fs::write(location.join(".ignore"), "original.md\n").unwrap();
        fs::write(location.join("child/replacement.md"), "# Replacement").unwrap();

        let (paths, truncated) = scan(
            &root,
            verified.handle,
            &roots,
            true,
            true,
            100,
            SubdirectoryErrors::Report,
        )
        .unwrap();
        assert_eq!(paths, [PathBuf::from("child").join("original.md")]);
        assert!(!truncated);
        let guide = scan_guide(
            &root,
            guide_handle,
            &roots,
            true,
            true,
            GuideLimits::new(100),
            open_below,
        )
        .unwrap();
        assert_eq!(guide.paths, paths);
        assert_eq!(guide.entry_limit, None);
        assert!(!guide.incomplete);
        assert!(directory.verify(&root, &roots, false).is_err());
    }

    #[test]
    fn the_directory_depth_limit_is_reported_as_truncation() {
        let temp = tempfile::tempdir().unwrap();
        let roots = AllowedRoots::new();
        roots.register(&temp.path().to_string_lossy()).unwrap();
        let root = roots.resolve(&temp.path().to_string_lossy()).unwrap();
        fs::write(root.join("visible.md"), "# Visible").unwrap();
        let mut deep = root.clone();
        for _ in 0..MAX_OPEN_DIRECTORIES {
            deep.push("d");
        }
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("deep.md"), "# Deep").unwrap();

        let (paths, truncated) = RegisteredDirectory::capture(&root, &roots)
            .unwrap()
            .open_verified(&root, &roots)
            .unwrap()
            .markdown_paths(
                true,
                false,
                2 * MAX_OPEN_DIRECTORIES,
                SubdirectoryErrors::Report,
            )
            .unwrap();
        assert_eq!(paths, [PathBuf::from("visible.md")]);
        assert!(truncated);

        let guide = RegisteredDirectory::capture(&root, &roots)
            .unwrap()
            .open_verified(&root, &roots)
            .unwrap()
            .guide_markdown_paths(true, false, 2 * MAX_OPEN_DIRECTORIES)
            .unwrap();
        assert_eq!(guide.paths, paths);
        assert!(guide.incomplete);
        assert_eq!(guide.entry_limit, None);
    }
}
