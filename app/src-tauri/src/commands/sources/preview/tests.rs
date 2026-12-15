use super::super::archive::build_zip_source;
use super::super::test_helpers::create_zip;
use super::*;

#[test]
fn native_link_preview_distinguishes_ready_missing_and_source_mismatch() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("current.md"), "# Current").unwrap();
    std::fs::write(
        directory.path().join("target.md"),
        "---\ntitle: Target\n---\n# Target\nPreview body",
    )
    .unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let source = NativeSource::from_fixture(directory.path(), &roots);
    let current = DocumentRef {
        source_id: "source-a".to_string(),
        path: "current.md".to_string(),
    };
    let target = DocumentRef {
        source_id: "source-a".to_string(),
        path: "target.md".to_string(),
    };

    let ready = read_native_link_preview(&source, &target, &roots, 7).unwrap();
    assert!(matches!(
        ready,
        LinkPreviewReadResponse::Ready {
            raw_prefix,
            source_generation: 7,
            truncated: false,
            ..
        } if raw_prefix.contains("Preview body")
    ));

    let missing = read_native_link_preview(
        &source,
        &DocumentRef {
            path: "missing.md".to_string(),
            ..target.clone()
        },
        &roots,
        7,
    )
    .unwrap();
    assert_eq!(
        missing,
        LinkPreviewReadResponse::Missing {
            source_generation: 7
        }
    );
    assert!(ensure_same_preview_source(
        &current,
        &DocumentRef {
            source_id: "source-b".to_string(),
            path: "target.md".to_string(),
        }
    )
    .is_err());
}

#[test]
fn link_preview_prefix_truncates_only_incomplete_utf8_tail() {
    let mut bytes = vec![b'a'; MAX_LINK_PREVIEW_BYTES as usize - 1];
    bytes.extend_from_slice(&"あ".as_bytes()[..2]);

    let (raw, truncated) = decode_link_preview_prefix(bytes, MAX_LINK_PREVIEW_BYTES + 1).unwrap();

    assert!(truncated);
    assert_eq!(raw.len(), MAX_LINK_PREVIEW_BYTES as usize - 1);
    assert!(decode_link_preview_prefix(vec![0xff], 1).is_err());
}

#[test]
fn link_preview_response_uses_frontend_camel_case_contract() {
    let ready = serde_json::to_value(LinkPreviewReadResponse::Ready {
        path: "target.md".to_string(),
        raw_prefix: "# Preview".to_string(),
        byte_size: 9,
        truncated: false,
        source_generation: 4,
    })
    .unwrap();
    assert_eq!(ready["status"], "ready");
    assert_eq!(ready["rawPrefix"], "# Preview");
    assert_eq!(ready["byteSize"], 9);
    assert_eq!(ready["sourceGeneration"], 4);
    assert!(ready.get("raw_prefix").is_none());
    assert!(ready.get("source_generation").is_none());

    let missing = serde_json::to_value(LinkPreviewReadResponse::Missing {
        source_generation: 4,
    })
    .unwrap();
    assert_eq!(missing["status"], "missing");
    assert_eq!(missing["sourceGeneration"], 4);
}

#[test]
fn zip_link_preview_reads_prefix_and_reports_missing() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("preview.zip");
    create_zip(
        &archive_path,
        &[
            ("current.md", b"# Current"),
            ("target.md", b"# Target\nZIP preview"),
        ],
    );
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();
    let target = DocumentRef {
        source_id: "zip".to_string(),
        path: "target.md".to_string(),
    };

    assert!(matches!(
        read_zip_link_preview(&source, &target, 3).unwrap(),
        LinkPreviewReadResponse::Ready {
            raw_prefix,
            source_generation: 3,
            ..
        } if raw_prefix.contains("ZIP preview")
    ));
    assert_eq!(
        read_zip_link_preview(
            &source,
            &DocumentRef {
                path: "missing.md".to_string(),
                ..target
            },
            3
        )
        .unwrap(),
        LinkPreviewReadResponse::Missing {
            source_generation: 3
        }
    );
}
