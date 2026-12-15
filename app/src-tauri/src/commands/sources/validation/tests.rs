use super::super::archive::build_zip_source;
use super::super::test_helpers::create_zip;
use super::super::NativeSource;
use super::*;

#[test]
fn reference_validation_guard_rejects_concurrent_work_and_recovers() {
    let guard = ReferenceValidationGuard::acquire().unwrap();
    assert!(ReferenceValidationGuard::acquire().is_err());
    drop(guard);
    assert!(ReferenceValidationGuard::acquire().is_ok());
}

#[test]
fn reference_validation_marks_limited_documents_incomplete_and_truncated() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(
        directory.path().join("current.md"),
        "[a](a.md#A) [b](b.md#B) [c](c.md#C)",
    )
    .unwrap();
    for (path, heading) in [("a.md", "A"), ("b.md", "B"), ("c.md", "C")] {
        std::fs::write(directory.path().join(path), format!("# {heading}\npadding")).unwrap();
    }
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let info = registry
        .register_native(
            roots.resolve(&directory.path().to_string_lossy()).unwrap(),
            &roots,
        )
        .unwrap();
    let document = DocumentRef {
        source_id: info.id,
        path: "current.md".to_string(),
    };

    let document_limited = build_reference_validation_with_limits(
        &document,
        true,
        false,
        &roots,
        &registry,
        ReferenceValidationLimits {
            max_documents: 2,
            max_total_bytes: usize::MAX,
            ..REFERENCE_VALIDATION_LIMITS
        },
    )
    .unwrap();
    assert!(document_limited.truncated);
    assert_eq!(document_limited.heading_documents.len(), 2);
    assert!(document_limited
        .heading_documents
        .iter()
        .all(|entry| entry.complete));

    let byte_limited = build_reference_validation_with_limits(
        &document,
        true,
        false,
        &roots,
        &registry,
        ReferenceValidationLimits {
            max_documents: 3,
            max_total_bytes: 51,
            ..REFERENCE_VALIDATION_LIMITS
        },
    )
    .unwrap();
    assert!(byte_limited.truncated);
    assert!(byte_limited
        .heading_documents
        .iter()
        .any(|entry| !entry.complete));
}

#[test]
fn reference_validation_scans_only_for_cross_document_headings() {
    let folder = tempfile::tempdir().unwrap();
    let current = folder.path().join("current.md");
    let roots = AllowedRoots::new();
    roots.register(&folder.path().to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let root = roots.resolve(&folder.path().to_string_lossy()).unwrap();
    let source = registry.register_native(root, &roots).unwrap();
    let document = DocumentRef {
        source_id: source.id,
        path: "current.md".into(),
    };
    let validate = || {
        build_reference_validation_with_limits(
            &document,
            true,
            false,
            &roots,
            &registry,
            ReferenceValidationLimits {
                max_candidate_entries: 1,
                ..REFERENCE_VALIDATION_LIMITS
            },
        )
        .unwrap()
    };

    std::fs::write(
        &current,
        "# Here\n[here](#here) ![image](missing.png) [plain](other.md)",
    )
    .unwrap();
    let local = validate();
    assert!(!local.truncated);
    assert_eq!(local.heading_references.len(), 1);
    assert_eq!(local.image_problems.len(), 1);

    std::fs::write(current, "[other](other.md#heading)").unwrap();
    assert!(validate().truncated);
}

#[test]
fn native_reference_validation_finds_image_and_heading_problems() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir(directory.path().join("guide")).unwrap();
    std::fs::write(directory.path().join("image.png"), b"image").unwrap();
    std::fs::write(directory.path().join("target.md"), "# Exists\n").unwrap();
    #[cfg(windows)]
    let inside_absolute = normalize_path_for_frontend(
        &std::fs::canonicalize(directory.path().join("image.png")).unwrap(),
    );
    #[cfg(windows)]
    let outside_absolute = if inside_absolute.to_ascii_uppercase().starts_with("Z:") {
        "Y:/outside-hiranoa/image.png"
    } else {
        "Z:/outside-hiranoa/image.png"
    };
    #[cfg(windows)]
    let absolute_images =
        format!("![absolute ok]({inside_absolute}) ![absolute outside]({outside_absolute})");
    #[cfg(not(windows))]
    let absolute_images = "";
    std::fs::write(
        directory.path().join("guide/current.md"),
        format!("# Current\n\n[ok](#current) [bad](#missing) [[#Current]] [[target#Exists]] [[target#Missing]]\n\n![ok](../image.png) ![root](/image.png) {absolute_images} ![missing](missing.png) ![again](missing.png) ![root missing](/missing-root.png) ![outside](../../outside.png) ![remote](https://example.com/image.png)"),
    )
    .unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let info = registry
        .register_native(
            roots.resolve(&directory.path().to_string_lossy()).unwrap(),
            &roots,
        )
        .unwrap();

    let response = build_reference_validation(
        &DocumentRef {
            source_id: info.id,
            path: "guide/current.md".to_string(),
        },
        true,
        false,
        &roots,
        &registry,
    )
    .unwrap();

    #[cfg(windows)]
    assert_eq!(response.image_problems.len(), 4);
    #[cfg(not(windows))]
    assert_eq!(response.image_problems.len(), 3);
    assert!(response.image_problems.iter().any(|problem| {
        problem.raw_target == "missing.png"
            && problem.status == ReferenceProblemStatus::Missing
            && problem.reference_count == 2
    }));
    assert!(response.image_problems.iter().any(|problem| {
        problem.raw_target == "../../outside.png"
            && problem.status == ReferenceProblemStatus::OutsideSource
    }));
    assert!(response.image_problems.iter().any(|problem| {
        problem.raw_target == "/missing-root.png"
            && problem.status == ReferenceProblemStatus::Missing
    }));
    #[cfg(windows)]
    assert!(response.image_problems.iter().any(|problem| {
        problem.raw_target == "<absolute-path>"
            && problem.status == ReferenceProblemStatus::OutsideSource
            && problem.reference_count == 1
    }));
    assert_eq!(response.heading_references.len(), 5);
    assert_eq!(response.heading_documents.len(), 2);
    assert!(response
        .heading_documents
        .iter()
        .all(|document| document.complete));
    assert!(!response.truncated);
}

#[test]
fn native_reference_validation_anonymizes_unc_image_paths() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::write(
        directory.path().join("current.md"),
        "![unc](//server/share/image.png)",
    )
    .unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let info = registry
        .register_native(
            roots.resolve(&directory.path().to_string_lossy()).unwrap(),
            &roots,
        )
        .unwrap();

    let response = build_reference_validation(
        &DocumentRef {
            source_id: info.id,
            path: "current.md".to_string(),
        },
        true,
        false,
        &roots,
        &registry,
    )
    .unwrap();

    assert_eq!(response.image_problems.len(), 1);
    assert_eq!(response.image_problems[0].raw_target, "<absolute-path>");
    assert_eq!(
        response.image_problems[0].status,
        ReferenceProblemStatus::OutsideSource
    );
    assert_eq!(response.image_problems[0].reference_count, 1);
}

#[test]
fn zip_reference_validation_uses_indexed_entries_and_outlines() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("notes.zip");
    create_zip(
        &archive_path,
        &[
            (
                "current.md",
                b"[target](target.md#Exists) ![ok](image.png) ![missing](missing.png)",
            ),
            ("target.md", b"# Exists\n"),
            ("image.png", b"image"),
        ],
    );
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let canonical = roots.resolve(&archive_path.to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let info = registry
        .register_zip(build_zip_source(canonical, &roots).unwrap())
        .unwrap();

    let response = build_reference_validation(
        &DocumentRef {
            source_id: info.id,
            path: "current.md".to_string(),
        },
        true,
        false,
        &roots,
        &registry,
    )
    .unwrap();

    assert_eq!(response.image_problems.len(), 1);
    assert_eq!(response.image_problems[0].raw_target, "missing.png");
    assert_eq!(
        response.image_problems[0].status,
        ReferenceProblemStatus::Missing
    );
    assert_eq!(response.heading_references.len(), 1);
    assert_eq!(response.heading_documents[0].headings[0].text, "Exists");
    assert!(!response.truncated);
}

#[test]
fn reference_validation_bounds_serialized_response() {
    let directory = tempfile::tempdir().unwrap();
    let mut markdown = "[missing](#missing)\n".to_string();
    let large_heading = "\\\"".repeat(300);
    for _ in 0..2_000 {
        markdown.push_str(&format!("# {large_heading}\n"));
    }
    std::fs::write(directory.path().join("current.md"), markdown).unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let info = registry
        .register_native(
            roots.resolve(&directory.path().to_string_lossy()).unwrap(),
            &roots,
        )
        .unwrap();

    let response = build_reference_validation(
        &DocumentRef {
            source_id: info.id,
            path: "current.md".to_string(),
        },
        true,
        false,
        &roots,
        &registry,
    )
    .unwrap();

    assert!(response.truncated);
    assert!(serde_json::to_vec(&response).unwrap().len() <= MAX_REFERENCE_VALIDATION_BYTES);
    assert!(!response.heading_documents[0].complete);
}

#[cfg(any(unix, windows))]
#[test]
fn native_image_reference_validation_uses_the_opened_target_extension() {
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    #[cfg(windows)]
    use std::os::windows::fs::symlink_file as symlink;

    let directory = tempfile::tempdir().unwrap();
    let supported = directory.path().join("pixel.PNG");
    let unsupported = directory.path().join("notes.txt");
    std::fs::write(&supported, b"image fixture").unwrap();
    std::fs::write(&unsupported, b"text fixture").unwrap();
    let image_named_link = directory.path().join("notes.png");
    if let Err(error) = symlink(&unsupported, &image_named_link) {
        #[cfg(windows)]
        if error.raw_os_error() == Some(1314) {
            eprintln!("symlink test requires Developer Mode or symlink privilege");
            return;
        }
        panic!("cannot create test symlink: {error}");
    }
    symlink(&supported, directory.path().join("pixel.link")).unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));
    assert_eq!(
        validate_image_reference(&backend, "guide.md", "notes.png", &roots),
        Some(ReferenceProblemStatus::Unverifiable)
    );
    assert_eq!(
        validate_image_reference(&backend, "guide.md", "pixel.link", &roots),
        None
    );
}
