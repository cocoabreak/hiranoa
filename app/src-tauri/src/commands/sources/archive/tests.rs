use super::super::test_helpers::create_zip;
use super::super::{SourceBackend, SourceRegistry};
use super::directory::{find_single_eocd_candidate, MAX_ZIP64_EXTENSIBLE_DATA_BYTES};
use super::*;
use crate::commands::file::{build_markdown_content, MAX_MARKDOWN_BYTES};
use std::io::Write;
use zip::write::SimpleFileOptions;

#[test]
fn zip_source_lists_implicit_directories_and_reads_markdown() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("docs.zip");
    create_zip(
        &archive_path,
        &[
            ("guide/readme.md", b"# ZIP document"),
            ("guide/image.png", b"not-a-real-png"),
            ("ignored.txt", b"ignored"),
        ],
    );
    let sibling = directory.path().join("secret.md");
    std::fs::write(&sibling, "secret").unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    assert!(roots.resolve(&sibling.to_string_lossy()).is_err());
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();
    let root = DocumentRef {
        source_id: "zip-test".to_string(),
        path: String::new(),
    };
    let root_entries = list_zip_entries(&source, &root);
    assert_eq!(root_entries.len(), 1);
    assert_eq!(root_entries[0].name, "guide");
    assert!(root_entries[0].is_dir);

    let guide = DocumentRef {
        source_id: "zip-test".to_string(),
        path: "guide".to_string(),
    };
    let guide_entries = list_zip_entries(&source, &guide);
    assert_eq!(guide_entries.len(), 1);
    assert_eq!(guide_entries[0].name, "readme.md");
    let bytes = read_zip_entry(&source, "guide/readme.md", MAX_MARKDOWN_BYTES, &roots).unwrap();
    assert_eq!(bytes, b"# ZIP document");

    let registry = SourceRegistry::new();
    let registered = registry.register_zip(source.clone()).unwrap();
    assert_eq!(registered.generation, 0);
    let reloaded = registry.replace_zip(&registered.id, source).unwrap();
    assert_eq!(reloaded.generation, 1);
}

#[test]
fn zip_markdown_uses_expanded_size_for_large_file_confirmation() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("large-markdown.zip");
    let expanded_size = 6 * 1024 * 1024;
    let mut markdown = Vec::with_capacity(expanded_size);
    let mut line_number = 0u64;
    while markdown.len() < expanded_size {
        writeln!(
            markdown,
            "line {line_number:08x}: archive size checks use expanded markdown bytes"
        )
        .unwrap();
        line_number += 1;
    }
    markdown.truncate(expanded_size);

    let file = File::create(&archive_path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .start_file(
            "large.md",
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )
        .unwrap();
    writer.write_all(&markdown).unwrap();
    writer.finish().unwrap();

    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();
    let entry = source.entries.get("large.md").unwrap();
    assert!(entry.compressed_size < entry.uncompressed_size);

    let bytes = read_zip_entry(&source, "large.md", MAX_MARKDOWN_BYTES, &roots).unwrap();
    let byte_size = bytes.len() as u64;
    let raw = String::from_utf8(bytes).unwrap();
    let content = build_markdown_content(raw, byte_size);

    assert_eq!(content.byte_size, expanded_size as u64);
    assert!(content.requires_confirmation);
}

#[test]
fn zip_source_rejects_parent_traversal_entries() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("unsafe.zip");
    create_zip(&archive_path, &[("../secret.md", b"secret")]);
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let canonical = roots.resolve(&archive_path.to_string_lossy()).unwrap();
    assert!(build_zip_source(canonical, &roots).is_err());
}

#[test]
fn zip_source_supports_utf8_names_and_empty_archives() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("日本語.zip");
    create_zip(&archive_path, &[("資料/案内.md", "# 案内".as_bytes())]);
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();
    assert!(source.entries.contains_key("資料/案内.md"));

    let empty_path = directory.path().join("empty.zip");
    create_zip(&empty_path, &[]);
    roots
        .register_zip_file(&empty_path.to_string_lossy())
        .unwrap();
    let empty = build_zip_source(
        roots.resolve(&empty_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();
    assert!(empty.entries.is_empty());
}

#[test]
fn zip_source_rejects_corrupt_and_case_colliding_archives() {
    let directory = tempfile::tempdir().unwrap();
    let corrupt_path = directory.path().join("corrupt.zip");
    std::fs::write(&corrupt_path, b"not a zip").unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&corrupt_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&corrupt_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());

    let duplicate_path = directory.path().join("duplicate.zip");
    create_zip(
        &duplicate_path,
        &[("Guide.md", b"first"), ("guide.md", b"second")],
    );
    roots
        .register_zip_file(&duplicate_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&duplicate_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());

    let collision_path = directory.path().join("file-directory-collision.zip");
    create_zip(
        &collision_path,
        &[("guide", b"file"), ("guide/readme.md", b"# nested")],
    );
    roots
        .register_zip_file(&collision_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&collision_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());

    let implicit_case_collision = directory.path().join("implicit-case-collision.zip");
    create_zip(
        &implicit_case_collision,
        &[("A/one.md", b"one"), ("a/two.md", b"two")],
    );
    roots
        .register_zip_file(&implicit_case_collision.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots
            .resolve(&implicit_case_collision.to_string_lossy())
            .unwrap(),
        &roots
    )
    .is_err());
}

#[test]
fn zip_source_rejects_overlapping_compressed_data_ranges() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("overlap.zip");
    create_zip(&archive_path, &[("one.md", b"same"), ("two.md", b"same")]);
    let mut bytes = std::fs::read(&archive_path).unwrap();
    let central_headers = bytes
        .windows(4)
        .enumerate()
        .filter_map(|(index, window)| (window == b"PK\x01\x02").then_some(index))
        .collect::<Vec<_>>();
    assert_eq!(central_headers.len(), 2);
    let first_local_offset = bytes[central_headers[0] + 42..central_headers[0] + 46].to_vec();
    bytes[central_headers[1] + 42..central_headers[1] + 46].copy_from_slice(&first_local_offset);
    std::fs::write(&archive_path, bytes).unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();

    assert!(build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());
}

#[test]
fn zip_preflight_rejects_large_zip64_extensible_data_sector() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("zip64-extensible.zip");
    let mut bytes = vec![0u8; 98];
    bytes[0..4].copy_from_slice(b"PK\x06\x06");
    bytes[4..12].copy_from_slice(&(44 + MAX_ZIP64_EXTENSIBLE_DATA_BYTES + 1).to_le_bytes());
    bytes[56..60].copy_from_slice(b"PK\x06\x07");
    bytes[72..76].copy_from_slice(&1u32.to_le_bytes());
    bytes[76..80].copy_from_slice(b"PK\x05\x06");
    bytes[84..86].copy_from_slice(&u16::MAX.to_le_bytes());
    bytes[86..88].copy_from_slice(&u16::MAX.to_le_bytes());
    bytes[88..92].copy_from_slice(&u32::MAX.to_le_bytes());
    bytes[92..96].copy_from_slice(&u32::MAX.to_le_bytes());
    std::fs::write(&archive_path, bytes).unwrap();
    let mut file = File::open(&archive_path).unwrap();

    assert!(preflight_zip_directory(&mut file, 98).is_err());
}

#[test]
fn zip_preflight_rejects_ambiguous_eocd_inside_comment() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("ambiguous-eocd.zip");
    create_zip(&archive_path, &[("note.md", b"note")]);
    let mut bytes = std::fs::read(&archive_path).unwrap();
    let real_eocd = bytes
        .windows(4)
        .rposition(|window| window == b"PK\x05\x06")
        .unwrap();
    bytes[real_eocd + 20..real_eocd + 22].copy_from_slice(&22u16.to_le_bytes());
    let mut fake_eocd = vec![0u8; 22];
    fake_eocd[..4].copy_from_slice(b"PK\x05\x06");
    fake_eocd[8..10].copy_from_slice(&1u16.to_le_bytes());
    fake_eocd[10..12].copy_from_slice(&1u16.to_le_bytes());
    bytes.extend(fake_eocd);
    std::fs::write(&archive_path, bytes).unwrap();
    let mut file = File::open(&archive_path).unwrap();
    let file_size = file.metadata().unwrap().len();

    assert!(preflight_zip_directory(&mut file, file_size).is_err());
}

#[test]
fn zip_eocd_scan_rejects_dense_signatures_without_collecting_them() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("dense-eocd-signatures.zip");
    let mut bytes = Vec::with_capacity(1024 * 1024);
    while bytes.len() < 1024 * 1024 {
        let mut eocd = [0u8; 22];
        eocd[..4].copy_from_slice(b"PK\x05\x06");
        bytes.extend_from_slice(&eocd);
    }
    std::fs::write(&archive_path, &bytes).unwrap();
    let mut file = File::open(&archive_path).unwrap();

    assert!(find_single_eocd_candidate(&mut file, bytes.len() as u64).is_err());
}

#[test]
fn zip_preflight_rejects_trailing_fake_eocd_that_zip_parser_would_skip() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("trailing-fake-eocd.zip");
    create_zip(&archive_path, &[("note.md", b"note")]);
    let mut bytes = std::fs::read(&archive_path).unwrap();
    let fake_offset = u32::try_from(bytes.len()).unwrap();
    let mut fake_eocd = vec![0u8; 22];
    fake_eocd[..4].copy_from_slice(b"PK\x05\x06");
    fake_eocd[8..10].copy_from_slice(&1u16.to_le_bytes());
    fake_eocd[10..12].copy_from_slice(&1u16.to_le_bytes());
    fake_eocd[16..20].copy_from_slice(&fake_offset.to_le_bytes());
    bytes.extend(fake_eocd);
    std::fs::write(&archive_path, bytes).unwrap();
    let mut file = File::open(&archive_path).unwrap();
    let file_size = file.metadata().unwrap().len();

    assert!(preflight_zip_directory(&mut file, file_size).is_err());
}

#[test]
fn zip_preflight_rejects_fake_eocd_that_would_fallback_after_partial_directory() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("partial-directory-fallback.zip");
    create_zip(&archive_path, &[("one.md", b"one"), ("two.md", b"two")]);
    let mut bytes = std::fs::read(&archive_path).unwrap();
    let last_central = bytes
        .windows(4)
        .rposition(|window| window == b"PK\x01\x02")
        .unwrap();
    // ZIP crateの通常EOCD探索窓より広いpaddingでも、前方の候補を見落とさない。
    bytes.extend(vec![0u8; 70_000]);
    let fake_offset = bytes.len();
    let mut fake_eocd = vec![0u8; 22];
    fake_eocd[..4].copy_from_slice(b"PK\x05\x06");
    fake_eocd[8..10].copy_from_slice(&2u16.to_le_bytes());
    fake_eocd[10..12].copy_from_slice(&2u16.to_le_bytes());
    fake_eocd[12..16].copy_from_slice(
        &u32::try_from(fake_offset - last_central)
            .unwrap()
            .to_le_bytes(),
    );
    fake_eocd[16..20].copy_from_slice(&u32::try_from(last_central).unwrap().to_le_bytes());
    bytes.extend(fake_eocd);
    std::fs::write(&archive_path, bytes).unwrap();
    let mut file = File::open(&archive_path).unwrap();
    let file_size = file.metadata().unwrap().len();

    assert!(preflight_zip_directory(&mut file, file_size).is_err());
}

#[test]
fn zip_source_rejects_excessively_deep_paths() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("deep.zip");
    let path = format!(
        "{}/note.md",
        vec!["a"; MAX_VIRTUAL_PATH_COMPONENTS].join("/")
    );
    create_zip(&archive_path, &[(path.as_str(), b"deep")]);
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());
}

#[test]
fn zip_source_rejects_excessive_aggregate_ancestor_work() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("aggregate-depth.zip");
    let file = File::create(&archive_path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let parent = vec!["abcdefghijklmn"; MAX_VIRTUAL_PATH_COMPONENTS - 1].join("/");
    for index in 0..150 {
        writer
            .start_file(format!("{parent}/{index}.md"), options)
            .unwrap();
    }
    writer.finish().unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();

    assert!(build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());
}

#[test]
fn zip_read_rejects_declared_size_that_differs_from_expanded_bytes() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("size-mismatch.zip");
    create_zip(&archive_path, &[("note.md", b"hello")]);
    let mut bytes = std::fs::read(&archive_path).unwrap();
    let central = bytes
        .windows(4)
        .position(|window| window == b"PK\x01\x02")
        .unwrap();
    bytes[central + 24..central + 28].copy_from_slice(&1u32.to_le_bytes());
    std::fs::write(&archive_path, bytes).unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();

    assert!(read_zip_entry(&source, "note.md", MAX_MARKDOWN_BYTES, &roots).is_err());
}

#[test]
fn zip_source_rejects_symlinks_and_extreme_compression_ratios() {
    let directory = tempfile::tempdir().unwrap();
    let symlink_path = directory.path().join("symlink.zip");
    let file = File::create(&symlink_path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .add_symlink(
            "link.md",
            "target.md",
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
    writer.finish().unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&symlink_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&symlink_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());

    let ratio_path = directory.path().join("ratio.zip");
    let file = File::create(&ratio_path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .start_file(
            "large.md",
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )
        .unwrap();
    writer.write_all(&vec![b'a'; 2 * 1024 * 1024]).unwrap();
    writer.finish().unwrap();
    roots
        .register_zip_file(&ratio_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&ratio_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());
}

#[test]
fn zip_read_revalidates_entry_identity_after_archive_replacement() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("replace.zip");
    create_zip(&archive_path, &[("first.md", b"first")]);
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();

    create_zip(&archive_path, &[("second.md", b"second")]);

    assert!(read_zip_entry(&source, "first.md", MAX_MARKDOWN_BYTES, &roots).is_err());
}

#[test]
fn preview_and_full_read_reject_a_mismatched_index_even_for_identical_contents() {
    let directory = tempfile::tempdir().unwrap();
    let archive = directory.path().join("docs.zip");
    create_zip(&archive, &[("first.md", b"same"), ("other.md", b"same")]);
    let roots = AllowedRoots::new();
    roots.register_zip_file(&archive.to_string_lossy()).unwrap();
    let mut source =
        build_zip_source(roots.resolve(&archive.to_string_lossy()).unwrap(), &roots).unwrap();

    let (bytes, size) = source.read_prefix("first.md", 2).unwrap().unwrap();
    assert_eq!(bytes, b"sam");
    assert_eq!(size, 4);

    // Simulate a stale index without relying on replacement semantics of open files.
    let other_index = source.entries["other.md"].archive_index;
    source.entries.get_mut("first.md").unwrap().archive_index = other_index;
    assert!(source.read_prefix("first.md", 2).is_err());
    assert!(read_zip_entry(&source, "first.md", MAX_MARKDOWN_BYTES, &roots).is_err());
}

#[test]
fn zip_source_supports_zip64_entries() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("zip64.zip");
    let file = File::create(&archive_path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .start_file(
            "zip64.md",
            SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored)
                .large_file(true),
        )
        .unwrap();
    writer.write_all(b"# ZIP64").unwrap();
    writer.finish().unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let source = build_zip_source(
        roots.resolve(&archive_path.to_string_lossy()).unwrap(),
        &roots,
    )
    .unwrap();

    assert_eq!(
        read_zip_entry(&source, "zip64.md", MAX_MARKDOWN_BYTES, &roots).unwrap(),
        b"# ZIP64"
    );
}

#[test]
fn zip_source_rejects_unsupported_compression_and_too_many_entries() {
    let directory = tempfile::tempdir().unwrap();
    let unsupported_path = directory.path().join("unsupported.zip");
    create_zip(&unsupported_path, &[("note.md", b"unsupported")]);
    let mut bytes = std::fs::read(&unsupported_path).unwrap();
    for (signature, method_offset) in [
        ([0x50, 0x4b, 0x03, 0x04], 8),
        ([0x50, 0x4b, 0x01, 0x02], 10),
    ] {
        if let Some(index) = bytes
            .windows(signature.len())
            .position(|window| window == signature)
        {
            bytes[index + method_offset..index + method_offset + 2]
                .copy_from_slice(&99u16.to_le_bytes());
        }
    }
    std::fs::write(&unsupported_path, bytes).unwrap();
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&unsupported_path.to_string_lossy())
        .unwrap();
    assert!(build_zip_source(
        roots.resolve(&unsupported_path.to_string_lossy()).unwrap(),
        &roots
    )
    .is_err());

    let many_path = directory.path().join("many.zip");
    let file = File::create(&many_path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for index in 0..=MAX_ARCHIVE_ENTRIES {
        writer.start_file(format!("{index}.md"), options).unwrap();
    }
    writer.finish().unwrap();
    roots
        .register_zip_file(&many_path.to_string_lossy())
        .unwrap();
    assert!(
        build_zip_source(roots.resolve(&many_path.to_string_lossy()).unwrap(), &roots).is_err()
    );
}

#[test]
fn registering_same_zip_replaces_stale_index_and_increments_generation() {
    let directory = tempfile::tempdir().unwrap();
    let archive_path = directory.path().join("replace.zip");
    create_zip(&archive_path, &[("first.md", b"first")]);
    let roots = AllowedRoots::new();
    roots
        .register_zip_file(&archive_path.to_string_lossy())
        .unwrap();
    let canonical = roots.resolve(&archive_path.to_string_lossy()).unwrap();
    let registry = SourceRegistry::new();
    let first = registry
        .register_zip(build_zip_source(canonical.clone(), &roots).unwrap())
        .unwrap();

    create_zip(&archive_path, &[("second.md", b"second")]);
    let second = registry
        .register_zip(build_zip_source(canonical, &roots).unwrap())
        .unwrap();

    assert_eq!(second.id, first.id);
    assert_eq!(second.generation, first.generation + 1);
    let backend = registry.get(&second.id).unwrap();
    let SourceBackend::Zip(source) = backend.as_ref() else {
        panic!("ZIP source expected");
    };
    assert!(!source.entries.contains_key("first.md"));
    assert!(source.entries.contains_key("second.md"));
}
