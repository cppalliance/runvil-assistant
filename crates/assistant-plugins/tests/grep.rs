//! Grep results as seen by activity and the model.

use assistant_input::Snapshot;
use assistant_plugins::ThreadPlugins;
use assistant_project::Project;
use runvil_types::{ToolCall, ToolReply};
use serde_json::json;

async fn run(
    tools: &assistant_plugins::Tools,
    call: &ToolCall,
) -> Result<assistant_plugins::Execution, String> {
    tools
        .run_with(
            call,
            assistant_plugins::Callbacks::new(
                |_| Box::pin(async { runvil_host::plugin::Approval::AllowOnce }),
                |_| {},
            ),
        )
        .await
}

#[tokio::test]
async fn grep_distinguishes_a_rejected_pattern_from_a_missing_file() {
    let snapshot = Snapshot::new(vec![("log.txt".into(), "[WARN] orchard\nother".into())]).unwrap();
    let tools = ThreadPlugins::default()
        .turn(&snapshot, None, None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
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
    assert!(
        run(&tools, &grep(false))
            .await
            .unwrap()
            .output
            .contains("regex")
    );
    let hit = run(&tools, &grep(true)).await.unwrap();
    assert_eq!(hit.output, "/log.txt\n  1:[WARN] orchard");

    let missing = ToolCall::from_parts(
        "missing",
        "Grep",
        json!({"path":"/missing", "pattern":"orchard"}),
    )
    .unwrap();
    assert!(
        run(&tools, &missing)
            .await
            .unwrap()
            .output
            .contains("missing")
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
    let project = Project::new(root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project), None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
        .await
        .unwrap();
    let grep = |id: &str, path: &str, pattern: &str| {
        ToolCall::from_parts(id, "Grep", json!({"path": path, "pattern": pattern})).unwrap()
    };

    let small = grep("miss", "/project/small.log", "needle");
    let miss = run(&tools, &small).await.unwrap();
    assert_eq!(
        miss.output.lines().next(),
        Some("No matches found. Searched 1 file.")
    );

    // Neither case below reads file bytes. Only the invalid pattern fails.
    let invalid = grep("invalid", "/project/large.log", "[");
    assert!(
        run(&tools, &invalid)
            .await
            .unwrap()
            .output
            .contains("regex")
    );
    // An unsupported type also fails before the search. Do not diagnose a regex error.
    let mut bad_filter = grep("filter", "/project", "needle");
    bad_filter
        .arguments
        .insert("type".into(), json!("no-such-type"));
    assert!(
        run(&tools, &bad_filter)
            .await
            .unwrap()
            .output
            .contains("type")
    );
    let large = grep("skip", "/project/large.log", "needle");
    let skipped = run(&tools, &large).await.unwrap();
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
    // Filter behavior belongs to the plugin; the host forwards it unchanged.
    let _ = run(&tools, &filtered).await;
}

fn fixture_model() -> runvil_types::ModelDescriptor {
    runvil_types::ModelDescriptor::new(
        runvil_types::ModelId::new("fixture", "model").unwrap(),
        "Fixture",
        None,
        None,
    )
}
