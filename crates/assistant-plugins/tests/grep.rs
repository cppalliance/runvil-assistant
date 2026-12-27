//! Grep results as seen by activity and the model.

use assistant_plugins::{Project, Snapshot, ThreadPlugins};
use runvil_types::{ToolCall, ToolReply};
use serde_json::json;

const NO_SEARCH: &str = "Grep did not search any files. Check the pattern and filters. To match plain text, use literal=true.";

#[tokio::test]
async fn grep_distinguishes_a_rejected_pattern_from_a_missing_file() {
    let snapshot = Snapshot::new(vec![("log.txt".into(), "[WARN] orchard\nother".into())]).unwrap();
    let tools = ThreadPlugins::default()
        .turn(&snapshot, None)
        .await
        .unwrap();
    let grep = |literal| {
        ToolCall::from_parts(
            "search",
            "Grep",
            json!({"path":"/log.txt", "pattern":"[WARN", "literal":literal}),
        )
        .unwrap()
    };
    assert!(tools.describe(&grep(false)).is_some());
    assert_eq!(tools.run(&grep(false)).await.err(), Some(NO_SEARCH));
    let hit = tools.run(&grep(true)).await.unwrap();
    assert_eq!(hit.output, "/log.txt\n  1:[WARN] orchard");

    let remove = ToolCall::from_parts("rm", "Shell", json!({"command":"rm /log.txt"})).unwrap();
    assert_eq!(tools.run(&remove).await.unwrap().exit_code, Some(0));
    assert_eq!(
        tools.run(&grep(true)).await.err(),
        Some("Could not search file contents. Check the path, pattern and options.")
    );
}

#[tokio::test]
async fn grep_preserves_a_named_file_size_skip_and_rejects_a_bad_pattern() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    std::fs::File::create(root.join("large.log"))
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    std::fs::write(root.join("small.log"), "abc\n").unwrap();
    let project = Project::new("Sample".into(), root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project))
        .await
        .unwrap();
    let grep = |id: &str, path: &str, pattern: &str| {
        ToolCall::from_parts(id, "Grep", json!({"path": path, "pattern": pattern})).unwrap()
    };

    let small = grep("miss", "/project/small.log", "needle");
    let miss = tools.run(&small).await.unwrap();
    assert_eq!(
        miss.output.lines().next(),
        Some("No matches found. Searched 1 file.")
    );

    // Neither case below reads file bytes. Only the invalid pattern fails.
    let invalid = grep("invalid", "/project/large.log", "[");
    assert_eq!(tools.run(&invalid).await.err(), Some(NO_SEARCH));
    // An unsupported type also fails before the search. Do not diagnose a regex error.
    let mut bad_filter = grep("filter", "/project", "needle");
    bad_filter
        .arguments
        .insert("type".into(), json!("no-such-type"));
    assert!(tools.describe(&bad_filter).is_some());
    assert_eq!(tools.run(&bad_filter).await.err(), Some(NO_SEARCH));
    let large = grep("skip", "/project/large.log", "needle");
    let skipped = tools.run(&large).await.unwrap();
    assert_eq!(
        skipped.output,
        "No matches found. Searched 0 files.\n\n\
         [Skipped 1 entry: 1 file over 16777216 bytes. First: /project/large.log]\n\
         [No ignore rules ran: .gitignore is not applied, and only entries named .git are skipped.]"
    );
    assert_eq!(
        skipped.reply(1024),
        ToolReply::text(&large, &skipped.output)
    );

    let mut filtered = grep("filtered", "/project/large.log", "needle");
    filtered.arguments.insert("glob".into(), json!("*.txt"));
    assert!(tools.run(&filtered).await.is_err());
}
