use super::super::preview::read_resolved_link_preview;
use super::*;

#[test]
fn virtual_path_normalization_rejects_root_escape_and_absolute_paths() {
    assert_eq!(
        normalize_virtual_path("guide/./readme.md").unwrap(),
        "guide/readme.md"
    );
    assert_eq!(
        normalize_virtual_path("guide/../readme.md").unwrap(),
        "readme.md"
    );
    assert!(normalize_virtual_path("../secret.md").is_err());
    assert!(normalize_virtual_path("/secret.md").is_err());
    assert!(normalize_virtual_path("C:/secret.md").is_err());
    assert!(normalize_virtual_path("bad\0name.md").is_err());
    assert!(normalize_virtual_path("bad\\name.md").is_err());
}

#[test]
fn native_source_open_rejects_a_handle_from_another_allowed_root() {
    let directory = tempfile::tempdir().unwrap();
    let first = directory.path().join("source");
    let second = directory.path().join("source-other");
    let roots = AllowedRoots::new();
    for root in [&first, &second] {
        std::fs::create_dir(root).unwrap();
        std::fs::write(root.join("note.md"), "# Note").unwrap();
        roots.register(&root.to_string_lossy()).unwrap();
    }
    let source = NativeSource::from_fixture(&first, &roots);
    assert!(open_native_source_file(&source, "note.md", &roots).is_ok());
    let outside = second.join("note.md");
    let outside_handle = open_allowed_file(&roots, &outside.to_string_lossy()).unwrap();
    assert_eq!(
        open_native_source_file_with(&source, "note.md", &roots, |_, resolved| {
            assert_eq!(Path::new(resolved), source.root.join("note.md"));
            Ok(outside_handle)
        })
        .unwrap_err(),
        "ソースのルート外へ移動できません"
    );
}

#[cfg(any(unix, windows))]
#[test]
fn directory_index_rejects_symlink_escape_even_to_another_trusted_root() {
    let directory = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("index.md"), "secret").unwrap();
    let link = directory.path().join("escape");
    #[cfg(unix)]
    let result = std::os::unix::fs::symlink(outside.path(), &link);
    #[cfg(windows)]
    let result = std::os::windows::fs::symlink_dir(outside.path(), &link);
    if let Err(error) = result {
        #[cfg(windows)]
        if error.raw_os_error() == Some(1314) {
            eprintln!("symlink test requires Developer Mode or symlink privilege");
            return;
        }
        panic!("cannot create test symlink: {error}");
    }
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    roots.register(&outside.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));
    assert!(resolve_directory_index(&backend, "escape", &roots).is_err());
    assert!(read_resolved_link_preview(
        &backend,
        DocumentRef {
            source_id: "native".into(),
            path: "escape".into()
        },
        &roots,
        0
    )
    .is_err());
    std::fs::create_dir(directory.path().join("guide")).unwrap();
    let index = directory.path().join("guide/index.md");
    #[cfg(unix)]
    std::os::unix::fs::symlink(outside.path().join("index.md"), index).unwrap();
    #[cfg(windows)]
    std::os::windows::fs::symlink_file(outside.path().join("index.md"), index).unwrap();
    assert!(resolve_directory_index(&backend, "guide", &roots).is_err());
}
