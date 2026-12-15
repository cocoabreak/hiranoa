use super::super::NativeSource;
use super::*;

#[test]
fn wiki_target_extraction_ignores_code_and_same_document_anchors() {
    let raw = "[[Target]] [[Target#Heading|Alias]] [[#Local]] \\[[Escaped]] `[[InlineCode]]`\n\n<!-- [[Comment]] -->\n\n```md\n[[FencedCode]]\n```\n\n```\n[[UnclosedCode]]";
    let (targets, truncated) = extract_wiki_targets(raw, 10);
    assert_eq!(targets, vec!["Target", "Target"]);
    assert!(!truncated);

    let (limited, truncated) = extract_wiki_targets("[[A]] [[B]]", 1);
    assert_eq!(limited, vec!["A"]);
    assert!(truncated);

    let (after_malformed, truncated) = extract_wiki_targets("[[unclosed\n[[Valid]]", 10);
    assert_eq!(after_malformed, vec!["Valid"]);
    assert!(!truncated);

    let oversized = format!("[[{}]] [[Valid]]", "x".repeat(1_025));
    let (after_oversized, truncated) = extract_wiki_targets(&oversized, 10);
    assert_eq!(after_oversized, vec!["Valid"]);
    assert!(truncated);
}

#[test]
fn markdown_link_extraction_includes_document_links_and_excludes_unsafe_targets() {
    let raw = r#"
[target]: guide/reference.markdown#Details

[inline](guide/target.md#Section)
[reference][target]
[encoded](guide/encoded%2Emd)
![image](guide/image.md)
[external](https://example.com/page.md)
[file](file:///C:/secret.md)
[ftp](ftp://example.com/page.md)
[script](javascript:payload.md)
[query](guide/query.md?mode=raw)
[other](guide/file.txt)
[local](#heading)
`[code](guide/code.md)`
<a href="guide/html.md">HTML</a>
"#;
    let (links, truncated) = extract_markdown_links(raw, 20);
    assert!(!truncated);
    assert_eq!(links.len(), 4);
    assert_eq!(links[3].raw_target, "guide/file.txt");
    assert_eq!(links[0].raw_target, "guide/target.md");
    assert_eq!(links[0].anchor.as_deref(), Some("Section"));
    assert_eq!(links[1].raw_target, "guide/reference.markdown");
    assert_eq!(links[1].anchor.as_deref(), Some("Details"));
    assert_eq!(links[2].raw_target, "guide/encoded%2Emd");
    assert!(links
        .iter()
        .all(|link| link.kind == DocumentLinkKind::Markdown));
}

#[test]
fn markdown_link_resolution_distinguishes_missing_from_source_escape() {
    let directory = tempfile::tempdir().unwrap();
    let roots = AllowedRoots::new();
    roots.register(&directory.path().to_string_lossy()).unwrap();
    let backend = SourceBackend::Native(NativeSource::from_fixture(directory.path(), &roots));
    let paths = HashSet::from([
        "guide/current.md".to_string(),
        "target.md".to_string(),
        "read me.md".to_string(),
        "https:note.md".to_string(),
    ]);
    let lower = HashMap::from([
        ("target.md".to_string(), "target.md".to_string()),
        ("read me.md".to_string(), "read me.md".to_string()),
        ("https:note.md".to_string(), "https:note.md".to_string()),
    ]);

    assert!(matches!(
        resolve_markdown_link("guide/current.md", "../target.md", &backend, &paths, &lower, &roots),
        MarkdownLinkResolution::Resolved(path) if path == "target.md"
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "missing.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Missing
    ));
    assert!(matches!(
        resolve_markdown_link("guide/current.md", "/target.md", &backend, &paths, &lower, &roots),
        MarkdownLinkResolution::Resolved(path) if path == "target.md"
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "/../../outside.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "../../outside.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "C:/outside.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "C:/notes/target.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "//server/share/target.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "bad\0name.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link("guide/current.md", "/read%20me.md", &backend, &paths, &lower, &roots),
        MarkdownLinkResolution::Resolved(path) if path == "read me.md"
    ));
    assert!(matches!(
        resolve_markdown_link("guide/current.md", "/https:note.md", &backend, &paths, &lower, &roots),
        MarkdownLinkResolution::Resolved(path) if path == "https:note.md"
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "/bad%2",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
    assert!(matches!(
        resolve_markdown_link(
            "guide/current.md",
            "https%3A%2F%2Fexample.com%2Ftarget.md",
            &backend,
            &paths,
            &lower,
            &roots
        ),
        MarkdownLinkResolution::Excluded
    ));
}

#[test]
fn same_document_wiki_anchor_recovers_after_malformed_outer_start() {
    let (links, truncated) = extract_same_document_wiki_anchors("[[unclosed\n[[#Valid]]", 10);
    assert!(!truncated);
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].anchor.as_deref(), Some("Valid"));
}

#[test]
fn wiki_index_keeps_link_order_and_excludes_code_html_and_escaped_links() {
    let raw = concat!(
        "[[Guide#Start|Guide]] [[invalid] suffix]] \\[[Ignored]] ",
        "`[[#Inline]]` [[outer [[#Local|Here]]]]\n\n",
        "<!-- [[#Comment]] [[Comment]] -->\n\n",
        "```md\n[[InCode]] [[#AlsoInCode]]\n```\n\n",
        "[[Other]] [[#Other section]]",
    );
    let (links, truncated) = extract_wiki_links(raw, 10);
    assert!(!truncated);
    assert_eq!(
        links
            .iter()
            .map(|link| (link.raw_target.as_str(), link.anchor.as_deref()))
            .collect::<Vec<_>>(),
        [("Guide", Some("Start")), ("Other", None)]
    );

    let (anchors, truncated) = extract_same_document_wiki_anchors(raw, 1);
    assert!(truncated);
    assert_eq!(anchors.len(), 1);
    assert_eq!(anchors[0].anchor.as_deref(), Some("Local"));
}
