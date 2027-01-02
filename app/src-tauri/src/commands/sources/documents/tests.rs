use super::super::archive::build_zip_source;
use super::super::test_helpers::create_zip;
use super::*;

#[test]
fn listed_markdown_path_preserves_components_without_lossy_conversion() {
    assert_eq!(
        listed_markdown_path(&Path::new("docs").join("案内.md")).as_deref(),
        Some("docs/案内.md")
    );
    assert_eq!(listed_markdown_path(Path::new("docs/../other.md")), None);
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStringExt;
        let invalid = std::ffi::OsString::from_wide(&[0xd800, 46, 109, 100]);
        assert_eq!(listed_markdown_path(Path::new(&invalid)), None);
    }
    #[cfg(unix)]
    {
        assert_eq!(listed_markdown_path(Path::new(r"docs\.private.md")), None);
    }
}

#[test]
fn missing_directory_identity_disables_scans_without_disabling_known_files() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join("note.md"), "# Known document").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&folder.path().to_string_lossy()).unwrap();
    let source = NativeSource {
        root: roots.resolve(&folder.path().to_string_lossy()).unwrap(),
        directory: None,
    };
    assert!(open_native_source_file(&source, "note.md", &roots).is_ok());
    let backend = SourceBackend::Native(source);
    assert!(source_markdown_documents(&backend, "no-identity", true, true, &roots).is_err());
    assert!(reading_guide_listing(&backend, "no-identity", true, true, &roots, 10).is_err());
}

#[test]
fn native_source_lists_virtual_paths_without_windows_verbatim_prefix() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir(directory.path().join("docs")).unwrap();
    std::fs::write(directory.path().join("README.md"), "# Native").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let source = NativeSource::from_fixture(directory.path(), &roots);
    let root = DocumentRef {
        source_id: "native-test".to_string(),
        path: String::new(),
    };

    let entries = list_native_entries(&source, &root, false, &roots).unwrap();
    assert!(entries
        .iter()
        .any(|entry| entry.path == "docs" && entry.is_dir));
    assert!(entries
        .iter()
        .any(|entry| entry.path == "README.md" && !entry.is_dir));
    assert!(entries
        .iter()
        .all(|entry| !entry.path.contains("//?/") && !entry.path.contains("\\\\?\\")));
}

#[test]
fn source_text_limit_rejects_before_decoding_contents() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("invalid.md"), [0xff]).unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));

    assert_eq!(
        read_source_text_with_limit(&backend, "invalid.md", &roots, None, 0).unwrap(),
        None
    );
}

#[test]
fn native_markdown_collection_reports_entry_limit() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("one.md"), "# One").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));

    let (_, truncated) =
        collect_source_markdown_paths_with_status(&backend, true, false, &roots, 1).unwrap();
    assert!(truncated);
}

#[test]
fn reading_guide_finishes_each_level_before_visiting_deeper_directories() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    std::fs::create_dir_all(root.join("a/deep")).unwrap();
    std::fs::create_dir(root.join("b")).unwrap();
    for file in [
        "a/index.md",
        "b/start.md",
        "README.md",
        "a/deep/one.md",
        "a/deep/two.txt",
    ] {
        std::fs::write(root.join(file), "").unwrap();
    }
    let roots = AllowedRoots::new();
    roots.register(&root.to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(root, &roots));
    let list = |limit| {
        serde_json::to_value(
            reading_guide_listing(&backend, "guide", false, false, &roots, limit).unwrap(),
        )
        .unwrap()
    };
    // ルート 1 件、直下 3 件、その次の階層 3 件。各階層の列挙順には依存しない。
    assert_eq!(
        list(4)["documents"],
        serde_json::json!([{"sourceId":"guide","path":"README.md"}])
    );
    assert_eq!(
        list(7),
        serde_json::json!({
            "documents":[
                {"sourceId":"guide","path":"a/index.md"},
                {"sourceId":"guide","path":"b/start.md"},
                {"sourceId":"guide","path":"README.md"}
            ],
            "entryLimit":7,
            "incomplete":false
        })
    );
    assert_eq!(list(8)["entryLimit"], 8);
    assert!(list(9)["entryLimit"].is_null());
    assert_eq!(list(9)["documents"].as_array().unwrap().len(), 4);
}

#[test]
fn reading_guide_counts_only_included_entries_and_preserves_per_directory_rules() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    for folder in ["a/deep", "b/deep", ".git", "ignored"] {
        std::fs::create_dir_all(root.join(folder)).unwrap();
    }
    for file in [
        "a/deep/doc.md",
        "b/deep/doc.md",
        "ignored/other.md",
        ".hidden.md",
    ] {
        std::fs::write(root.join(file), "").unwrap();
    }
    std::fs::write(root.join(".gitignore"), "ignored/\n").unwrap();
    std::fs::write(root.join("a/.gitignore"), "doc.md\n").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&root.to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(root, &roots));
    let list = |hidden, ignore, limit| {
        serde_json::to_value(
            reading_guide_listing(&backend, "guide", hidden, ignore, &roots, limit).unwrap(),
        )
        .unwrap()
    };
    let exact = list(false, true, 6);
    assert_eq!(
        exact["documents"],
        serde_json::json!([{"sourceId":"guide","path":"b/deep/doc.md"}])
    );
    assert!(exact["entryLimit"].is_null());
    assert_eq!(list(false, true, 5)["entryLimit"], 5);
    assert_eq!(
        list(false, false, 20)["documents"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    assert_eq!(
        list(true, true, 20)["documents"].as_array().unwrap().len(),
        2
    );
}

#[test]
fn zip_markdown_collection_respects_hidden_file_setting() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("hidden.zip");
    create_zip(
        &archive_path,
        &[
            ("visible.md", b"visible"),
            (".private/hidden.md", b"hidden"),
        ],
    );
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let backend = SourceBackend::Zip(
        build_zip_source(
            roots.resolve(&archive_path.to_string_lossy()).unwrap(),
            &roots,
        )
        .unwrap(),
    );

    let visible_only = collect_source_markdown_paths(&backend, false, false, &roots).unwrap();
    assert_eq!(visible_only, vec!["visible.md"]);
    let with_hidden = collect_source_markdown_paths(&backend, true, false, &roots).unwrap();
    assert_eq!(with_hidden.len(), 2);
    let guide = reading_guide_listing(&backend, "zip", false, true, &roots, 1).unwrap();
    assert_eq!(
        serde_json::to_value(guide).unwrap(),
        serde_json::json!({
            "documents":[{"sourceId":"zip","path":"visible.md"}],
            "entryLimit":null,
            "incomplete":false
        })
    );
}

#[test]
fn source_markdown_documents_are_sorted_and_keep_source_identity() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("documents.zip");
    create_zip(
        &archive_path,
        &[("z-last.md", b"last"), ("docs/A-first.markdown", b"first")],
    );
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let backend = SourceBackend::Zip(
        build_zip_source(
            roots.resolve(&archive_path.to_string_lossy()).unwrap(),
            &roots,
        )
        .unwrap(),
    );

    let documents = source_markdown_documents(&backend, "quick-open", true, false, &roots).unwrap();
    assert_eq!(
        documents,
        vec![
            DocumentRef {
                source_id: "quick-open".to_string(),
                path: "docs/A-first.markdown".to_string(),
            },
            DocumentRef {
                source_id: "quick-open".to_string(),
                path: "z-last.md".to_string(),
            },
        ]
    );
}

#[test]
fn native_markdown_collection_reports_deleted_root() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().to_path_buf();
    let roots = AllowedRoots::new();
    roots.register(&root.to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(&root, &roots));
    directory.close().unwrap();

    let error = source_markdown_documents(&backend, "deleted", true, false, &roots)
        .expect_err("削除済みルートの走査は失敗として報告する必要がある");
    assert!(error.contains("文書ソースのフォルダーが変更されました"));
}

#[test]
fn a_replaced_root_invalidates_the_existing_source_and_warm_wiki_index() {
    let temp = tempfile::tempdir().unwrap();
    let location = temp.path().join("notes");
    std::fs::create_dir(&location).unwrap();
    std::fs::write(location.join("original.md"), "# Original").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&location.to_string_lossy()).unwrap();
    let root = roots.resolve(&location.to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let info = registry.register_native(root.clone(), &roots).unwrap();
    let backend = registry.get(&info.id).unwrap();
    let SourceBackend::Native(source) = backend.as_ref() else {
        panic!("expected a native source")
    };
    let index = crate::commands::wiki::WikiIndexState::new();
    let initial = index
        .get_or_build(&root, source.scan_directory().unwrap(), false, &roots)
        .unwrap();
    assert_eq!(initial, ["original.md"]);

    std::fs::rename(&location, temp.path().join("previous")).unwrap();
    std::fs::create_dir(&location).unwrap();
    std::fs::write(location.join("replacement.md"), "# Replacement").unwrap();
    assert!(source_markdown_documents(&backend, &info.id, true, false, &roots).is_err());
    assert!(index
        .get_or_build(&root, source.scan_directory().unwrap(), false, &roots)
        .is_err());

    let new_info = registry.register_native(root.clone(), &roots).unwrap();
    assert_ne!(new_info.id, info.id);
    let new_backend = registry.get(&new_info.id).unwrap();
    let SourceBackend::Native(new_source) = new_backend.as_ref() else {
        panic!("expected a native source")
    };
    let refreshed = index
        .get_or_build(&root, new_source.scan_directory().unwrap(), false, &roots)
        .unwrap();
    assert_eq!(refreshed, ["replacement.md"]);
}
