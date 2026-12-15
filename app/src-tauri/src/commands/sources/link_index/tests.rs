use super::super::archive::build_zip_source;
use super::super::paths::resolve_directory_index;
use super::super::preview::{read_resolved_link_preview, LinkPreviewReadResponse};
use super::super::test_helpers::create_zip;
use super::super::validation::build_reference_validation;
use super::super::NativeSource;
use super::*;

#[test]
fn backlink_cache_rejects_duplicate_builds_and_recovers_after_failure() {
    let state = LinkIndexState::new();
    let key = LinkCacheKey {
        source_id: "source".to_string(),
        generation: 1,
        show_hidden_files: false,
        respect_gitignore: true,
        include_wiki_links: true,
    };
    assert!(state.cached_or_reserve(&key, false).unwrap().is_none());
    assert!(state.cached_or_reserve(&key, false).is_err());
    let mut other_key = key.clone();
    other_key.source_id = "other".to_string();
    assert!(state.cached_or_reserve(&other_key, false).is_err());
    assert!(state
        .finish(key.clone(), Err("failed".to_string()))
        .is_err());
    assert!(state.cached_or_reserve(&key, false).unwrap().is_none());

    let index = CachedLinkIndex {
        created_at: Instant::now(),
        edges: Vec::new(),
        outgoing_by_source: HashMap::new(),
        incoming_by_target: HashMap::new(),
        broken_by_source: HashMap::new(),
        truncated: false,
    };
    state.finish(key.clone(), Ok(index)).unwrap();
    assert!(state.cached_or_reserve(&key, false).unwrap().is_some());
    assert!(state.cached_or_reserve(&key, true).unwrap().is_none());
    state
        .finish(
            key.clone(),
            Ok(CachedLinkIndex {
                created_at: Instant::now(),
                edges: Vec::new(),
                outgoing_by_source: HashMap::new(),
                incoming_by_target: HashMap::new(),
                broken_by_source: HashMap::new(),
                truncated: false,
            }),
        )
        .unwrap();
    let mut markdown_only_key = key;
    markdown_only_key.include_wiki_links = false;
    assert!(state
        .cached_or_reserve(&markdown_only_key, false)
        .unwrap()
        .is_none());
}

#[test]
fn link_cache_expires_stale_indexes() {
    let key = LinkCacheKey {
        source_id: "source".to_string(),
        generation: 2,
        show_hidden_files: true,
        respect_gitignore: false,
        include_wiki_links: false,
    };
    let stale = CachedLinkIndex {
        created_at: Instant::now() - BACKLINK_INDEX_TTL - Duration::from_secs(1),
        edges: Vec::new(),
        outgoing_by_source: HashMap::new(),
        incoming_by_target: HashMap::new(),
        broken_by_source: HashMap::new(),
        truncated: false,
    };
    let state = LinkIndexState(Arc::new(Mutex::new(LinkIndexInner {
        indexes: HashMap::from([(key.clone(), stale)]),
        in_flight: HashSet::new(),
    })));

    assert!(state.cached_or_reserve(&key, false).unwrap().is_none());
}

#[test]
fn link_context_sections_share_item_and_byte_limits() {
    let long_path = format!("{}.md", "a".repeat(1_000));
    let edges = (0..600)
        .map(|index| IndexedLinkEdge {
            source_path: format!("{index:04}-{long_path}"),
            target_path: Some(format!("target-{index:04}-{long_path}")),
            raw_target: None,
            anchor: Some("heading".repeat(20)),
            kind: DocumentLinkKind::Markdown,
            reference_count: 1,
        })
        .collect::<Vec<_>>();
    let index = CachedLinkIndex {
        created_at: Instant::now(),
        edges,
        outgoing_by_source: HashMap::new(),
        incoming_by_target: HashMap::new(),
        broken_by_source: HashMap::new(),
        truncated: false,
    };
    let ids = (0..600).collect::<Vec<_>>();
    let mut remaining = MAX_LINK_CONTEXT_BYTES;
    let (outgoing, outgoing_omitted) = index.section(&ids, "source", &mut remaining);
    let (incoming, incoming_omitted) = index.section(&ids, "source", &mut remaining);

    assert!(outgoing.items.len() <= MAX_LINK_CONTEXT_ITEMS);
    assert!(outgoing_omitted);
    assert!(incoming_omitted);
    assert_eq!(outgoing.total, Some(600));
    assert_eq!(incoming.total, Some(600));
    assert!(remaining < MAX_LINK_CONTEXT_BYTES);
}

#[test]
fn native_backlink_index_counts_only_links_resolving_to_the_target() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir(directory.path().join("sub")).unwrap();
    std::fs::create_dir(directory.path().join(".hidden")).unwrap();
    std::fs::write(directory.path().join("target.md"), "# Root target").unwrap();
    std::fs::write(directory.path().join("sub/target.md"), "# Nested target").unwrap();
    std::fs::write(
        directory.path().join("ref.md"),
        "[[target]] [[Target#Heading|Alias]] [[target.md]] `[[target]]`",
    )
    .unwrap();
    std::fs::write(directory.path().join("sub/ref.md"), "[[target]]").unwrap();
    std::fs::write(
        directory.path().join(".hidden/target.md"),
        "# Hidden target",
    )
    .unwrap();
    std::fs::write(directory.path().join("hidden-ref.md"), "[[.hidden/target]]").unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));

    let index = build_link_index(&backend, false, false, true, &roots).unwrap();
    let root_edges = &index.incoming_by_target["target.md"];
    assert_eq!(root_edges.len(), 2);
    assert_eq!(index.edges[root_edges[0]].source_path, "ref.md");
    assert_eq!(
        index.edges[root_edges[0]].reference_count + index.edges[root_edges[1]].reference_count,
        3
    );
    let nested_edge = index.incoming_by_target["sub/target.md"][0];
    assert_eq!(index.edges[nested_edge].source_path, "sub/ref.md");
    let hidden_edge = index.incoming_by_target[".hidden/target.md"][0];
    assert_eq!(index.edges[hidden_edge].source_path, "hidden-ref.md");
    assert!(!index.truncated);
}

#[test]
fn native_link_index_combines_markdown_wiki_and_broken_links() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir(directory.path().join("guide")).unwrap();
    std::fs::write(directory.path().join("target.md"), "# Target").unwrap();
    std::fs::write(
        directory.path().join("guide/current.md"),
        "[Target](/target.md#Intro) [again](../target.md#Intro) [[target]] [missing](missing.md) [self](current.md) [outside](../../outside.md)",
    )
    .unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));

    let index = build_link_index(&backend, true, false, true, &roots).unwrap();
    let outgoing = &index.outgoing_by_source["guide/current.md"];
    assert_eq!(outgoing.len(), 3);
    let markdown = outgoing
        .iter()
        .map(|id| &index.edges[*id])
        .find(|edge| {
            edge.kind == DocumentLinkKind::Markdown
                && edge.target_path.as_deref() == Some("target.md")
        })
        .unwrap();
    assert_eq!(markdown.anchor.as_deref(), Some("Intro"));
    assert_eq!(markdown.reference_count, 2);
    let broken = &index.edges[index.broken_by_source["guide/current.md"][0]];
    assert_eq!(broken.raw_target.as_deref(), Some("missing.md"));
    assert!(index
        .edges
        .iter()
        .all(|edge| edge.raw_target.as_deref() != Some("../../outside.md")));

    let without_wiki = build_link_index(&backend, true, false, false, &roots).unwrap();
    assert!(without_wiki
        .edges
        .iter()
        .all(|edge| edge.kind == DocumentLinkKind::Markdown));
    assert_eq!(without_wiki.outgoing_by_source["guide/current.md"].len(), 2);
}

#[test]
fn native_link_index_bounds_many_distinct_broken_links_and_long_anchors() {
    let directory = tempfile::tempdir().unwrap();
    let long_anchor = "a".repeat(48);
    let mut markdown = String::with_capacity(10 * 1024 * 1024);
    for index in 0..100_000 {
        markdown.push_str(&format!("[missing](missing-{index:06}.md#{long_anchor})\n"));
    }
    std::fs::write(directory.path().join("current.md"), markdown).unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));

    let index = build_link_index(&backend, true, false, true, &roots).unwrap();
    let broken_ids = &index.broken_by_source["current.md"];

    assert!(index.truncated);
    assert!(broken_ids.len() <= MAX_LINK_EDGES_PER_DOCUMENT);
    let retained_string_bytes = broken_ids
        .iter()
        .map(|edge_id| {
            let edge = &index.edges[*edge_id];
            edge.raw_target.as_ref().map_or(0, String::len)
                + edge.anchor.as_ref().map_or(0, String::len)
        })
        .sum::<usize>();
    assert!(retained_string_bytes <= MAX_LINK_STRINGS_PER_DOCUMENT);

    let mut remaining = MAX_LINK_CONTEXT_BYTES;
    let (response, omitted) = index.section(broken_ids, "current.md", &mut remaining);
    assert!(omitted);
    assert!(response.items.len() <= MAX_LINK_CONTEXT_ITEMS);
    assert_eq!(response.total, None);
    assert!(remaining < MAX_LINK_CONTEXT_BYTES);
}

#[test]
fn native_link_index_bounds_long_anchor_strings_before_edge_limit() {
    let directory = tempfile::tempdir().unwrap();
    let long_anchor = "a".repeat(512);
    let mut markdown = String::with_capacity(2 * 1024 * 1024);
    for index in 0..3_000 {
        markdown.push_str(&format!("[missing](missing-{index:04}.md#{long_anchor})\n"));
    }
    std::fs::write(directory.path().join("current.md"), markdown).unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));

    let index = build_link_index(&backend, true, false, true, &roots).unwrap();
    let broken_ids = &index.broken_by_source["current.md"];
    let retained_string_bytes = broken_ids
        .iter()
        .map(|edge_id| {
            let edge = &index.edges[*edge_id];
            edge.raw_target.as_ref().map_or(0, String::len)
                + edge.anchor.as_ref().map_or(0, String::len)
        })
        .sum::<usize>();
    let next_edge_bytes = "missing-0000.md".len() + long_anchor.len();

    assert!(index.truncated);
    assert!(broken_ids.len() < MAX_LINK_EDGES_PER_DOCUMENT);
    assert!(retained_string_bytes <= MAX_LINK_STRINGS_PER_DOCUMENT);
    assert!(retained_string_bytes.saturating_add(next_edge_bytes) > MAX_LINK_STRINGS_PER_DOCUMENT);
}

#[test]
fn zip_backlink_index_uses_virtual_documents() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("backlinks.zip");
    create_zip(
        &archive_path,
        &[("target.md", b"# Target"), ("guide/ref.md", b"[[target]]")],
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

    let index = build_link_index(&backend, true, false, true, &roots).unwrap();
    let edge = index.incoming_by_target["target.md"][0];
    assert_eq!(index.edges[edge].source_path, "guide/ref.md");
    assert!(!index.truncated);
}

#[test]
fn zip_link_index_resolves_markdown_paths_and_keeps_missing_targets() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("links.zip");
    create_zip(
        &archive_path,
        &[
            ("target.md", b"# Target"),
            (
                "guide/current.md",
                b"[target](/target.md#Intro) [missing](missing.md)",
            ),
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

    let index = build_link_index(&backend, true, false, false, &roots).unwrap();
    let resolved = &index.edges[index.incoming_by_target["target.md"][0]];
    assert_eq!(resolved.source_path, "guide/current.md");
    assert_eq!(resolved.anchor.as_deref(), Some("Intro"));
    assert!(resolved.raw_target.is_none());
    let broken = &index.edges[index.broken_by_source["guide/current.md"][0]];
    assert!(broken.target_path.is_none());
    assert_eq!(broken.raw_target.as_deref(), Some("missing.md"));
}

#[test]
fn directory_links_share_navigation_preview_index_and_heading_targets() {
    let directory = tempfile::tempdir().unwrap();
    let entries: &[(&str, &[u8])] = &[
        ("start.md", b"[slash](guide/#Details) [bare](guide#Details) [root](/#Home) [missing](empty/) [file](plain.md) [attachment](LICENSE) [image](image.png) [dot](release.v1/) [encoded](read%20me/)"),
        ("index.md", b"# Home"),
        ("guide/index.md", b"# Guide\n\n## Details\n\npreview-marker\n\n[parent](../#Home) [self](./#Details)"),
        ("empty/README.md", b"# Not an index"),
        ("plain.md", b"# Plain"),
        ("LICENSE", b"attachment"),
        ("image.png", b"image"),
        ("release.v1/index.md", b"# Versioned"),
        ("read me/index.md", b"# Spaces"),
    ];
    for (name, bytes) in entries {
        let path = directory.path().join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let native = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));
    let archive = directory.path().join("docs.zip");
    create_zip(&archive, entries);
    let zip = SourceBackend::Zip(
        build_zip_source(roots.resolve(&archive.to_string_lossy()).unwrap(), &roots).unwrap(),
    );
    for backend in [native, zip] {
        for (input, expected) in [
            ("guide", "guide/index.md"),
            ("guide/", "guide/index.md"),
            ("guide/.", "guide/index.md"),
            ("guide/..", "index.md"),
            ("", "index.md"),
            ("plain.md", "plain.md"),
            ("empty", "empty/index.md"),
            ("missing.md", "missing.md"),
            ("release.v1", "release.v1/index.md"),
        ] {
            assert_eq!(
                resolve_directory_index(&backend, input, &roots).unwrap(),
                expected
            );
        }
        for path in ["../outside", "/outside", "C:/outside", "bad\0name"] {
            assert!(resolve_directory_index(&backend, path, &roots).is_err());
        }
        let document = |path: &str| DocumentRef {
            source_id: "source".into(),
            path: path.into(),
        };
        assert!(
            matches!(read_resolved_link_preview(&backend, document("guide"), &roots, 2).unwrap(),
            LinkPreviewReadResponse::Ready { path, raw_prefix, source_generation: 2, .. }
                if path == "guide/index.md" && raw_prefix.contains("preview-marker"))
        );
        assert!(matches!(
            read_resolved_link_preview(&backend, document("empty"), &roots, 2).unwrap(),
            LinkPreviewReadResponse::Missing { .. }
        ));
        assert!(matches!(
            read_resolved_link_preview(&backend, document("missing.v1/"), &roots, 2).unwrap(),
            LinkPreviewReadResponse::Missing { .. }
        ));
        for path in ["LICENSE", "image.png"] {
            assert!(matches!(
                read_resolved_link_preview(&backend, document(path), &roots, 2).unwrap(),
                LinkPreviewReadResponse::Excluded { .. }
            ));
        }
        let index = build_link_index(&backend, true, false, false, &roots).unwrap();
        let incoming = &index.incoming_by_target["guide/index.md"];
        assert!(incoming
            .iter()
            .any(|id| index.edges[*id].source_path == "start.md"
                && index.edges[*id].anchor.as_deref() == Some("Details")));
        assert_eq!(index.broken_by_source["start.md"].len(), 1);
        assert_eq!(
            index.edges[index.broken_by_source["start.md"][0]]
                .raw_target
                .as_deref(),
            Some("empty/")
        );
        for path in [
            "index.md",
            "plain.md",
            "release.v1/index.md",
            "read me/index.md",
        ] {
            assert!(index.incoming_by_target.contains_key(path), "{path}");
        }
        let registry = SourceRegistry::new();
        let source = match backend {
            SourceBackend::Native(source) => registry.register_native(source.root, &roots).unwrap(),
            SourceBackend::Zip(source) => registry.register_zip(source).unwrap(),
        };
        let validation = build_reference_validation(
            &DocumentRef {
                source_id: source.id,
                path: "start.md".into(),
            },
            false,
            false,
            &roots,
            &registry,
        )
        .unwrap();
        assert!(validation
            .heading_references
            .iter()
            .any(|reference| reference.document.path == "guide/index.md"));
    }
}
