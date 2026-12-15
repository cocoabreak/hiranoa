use super::*;

#[test]
fn registry_reuses_native_root_and_rejects_unknown_ids() {
    let registry = SourceRegistry::new();
    let temp = tempfile::tempdir().unwrap();
    let roots = AllowedRoots::new();
    roots.register(&temp.path().to_string_lossy()).unwrap();
    let root = roots.resolve(&temp.path().to_string_lossy()).unwrap();
    let first = registry.register_native(root.clone(), &roots).unwrap();
    let second = registry.register_native(root, &roots).unwrap();
    assert_eq!(first.id, second.id);
    assert_eq!(registry.get(&first.id).unwrap().kind(), "native");
    assert!(registry.get("unknown").is_err());
}

#[cfg(windows)]
#[test]
fn history_uses_the_canonical_spelling_of_a_direct_document() {
    let temp = tempfile::tempdir().unwrap();
    let actual = temp.path().join("note.md");
    std::fs::write(&actual, "# Note").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&temp.path().to_string_lossy()).unwrap();
    let root = roots.resolve(&temp.path().to_string_lossy()).unwrap();
    let expected = roots.resolve(&actual.to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let source = registry.register_native(root, &roots).unwrap();
    let document = DocumentRef {
        source_id: source.id,
        path: "NOTE.md".into(),
    };
    assert_eq!(
        registry.history_document_path(&document, &roots).unwrap(),
        expected
    );
}
