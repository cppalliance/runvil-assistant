//! Read results as seen by activity and the model.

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
async fn unreviewed_reads_are_denied_and_leave_the_attachment_intact() {
    let files = Snapshot::new(vec![("note.txt".into(), "selected".into())]).unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, None, None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
        .await
        .unwrap();
    let call = ToolCall::from_parts("read", "Read", json!({"path":"/note.txt"})).unwrap();
    assert!(
        tools
            .run_with(
                &call,
                assistant_plugins::Callbacks::new(
                    |_| Box::pin(async { runvil_host::plugin::Approval::Deny }),
                    |_| {}
                )
            )
            .await
            .is_err()
    );
    assert!(
        run(&tools, &call)
            .await
            .unwrap()
            .output
            .contains("selected")
    );
}

#[tokio::test]
async fn temporary_reads_keep_attachments_separate_from_project_files() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("missing.txt"), "project only").unwrap();
    let project = Project::new(dir.path().canonicalize().unwrap());
    let files = Snapshot::new(vec![
        ("copied.txt".into(), "copy".into()),
        ("aux".into(), "auxiliary".into()),
        ("file.".into(), "dot".into()),
        ("draft [v2].txt".into(), "draft".into()),
    ])
    .unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, Some(project), None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
        .await
        .unwrap();
    let read = |path: &str| ToolCall::from_parts("read", "Read", json!({"path":path})).unwrap();
    for (path, expected) in [
        ("/copied.txt", "copy"),
        ("/aux", "auxiliary"),
        ("/file.", "dot"),
        ("/draft [v2].txt", "draft"),
        ("/project/missing.txt", "project only"),
    ] {
        assert_eq!(
            run(&tools, &read(path)).await.unwrap().output,
            expected,
            "{path}"
        );
    }
    let missing = read("/missing.txt");
    assert!(
        run(&tools, &missing)
            .await
            .unwrap()
            .output
            .contains("not found")
    );
}

#[tokio::test]
async fn plugin_read_diagnostics_are_preserved_without_host_text_interpretation() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let file = root.join("large.log");
    let mut bytes = b"first line\n".to_vec();
    bytes.resize(16 * 1024 * 1024 + 1, b'x');
    std::fs::write(&file, bytes).unwrap();
    let project = Project::new(root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project), None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
        .await
        .unwrap();
    let path = "/project/large.log";
    let read = |id: &str| ToolCall::from_parts(id, "Read", json!({"path":path})).unwrap();
    let message = run(&tools, &read("whole")).await.unwrap().output;
    assert!(message.contains("large"), "{message}");

    let range =
        ToolCall::from_parts("range", "Read", json!({"path":path, "offset":1, "limit":1})).unwrap();
    let selected = run(&tools, &range).await.unwrap();
    assert_eq!(selected.output, "first line\n... 1 line not shown ...");
    assert_eq!(
        selected.reply(1024),
        ToolReply::text(&range, &selected.output)
    );

    // Same path and exact plugin diagnostic, this time as genuine file data.
    let literal =
        "Error: File is too large to read: /project/large.log is over the limit of 16777216 bytes.";
    std::fs::write(&file, literal).unwrap();
    let call = read("literal");
    let result = run(&tools, &call).await.unwrap();
    assert_eq!(result.output, literal);
    assert_eq!(result.reply(1024), ToolReply::text(&call, literal));
}

#[tokio::test]
async fn a_pdf_must_fit_in_full_even_when_asking_for_one_line() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let file = root.join("large.PdF");
    // The plugin checks its byte ceiling before attempting PDF conversion.
    std::fs::File::create(&file)
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    let project = Project::new(root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project), None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
        .await
        .unwrap();
    let path = "/project/large.PdF";
    for (id, args) in [
        ("range", json!({"path":path,"offset":1,"limit":1})),
        ("whole", json!({"path":path})),
    ] {
        let call = ToolCall::from_parts(id, "Read", args).unwrap();
        assert!(run(&tools, &call).await.unwrap().output.contains("large"));
    }

    std::fs::write(file, []).unwrap();
    let call = ToolCall::from_parts("empty", "Read", json!({"path":path,"limit":1})).unwrap();
    assert_eq!(run(&tools, &call).await.unwrap().output, "File is empty.");
}

#[tokio::test]
async fn explicit_ranges_can_fill_a_complete_scan_block() {
    // Exactly one 1 MiB block. The next block tells the plugin it reached EOF.
    // A dotfile named .pdf has no extension and uses the text scanner.
    let middle = "x".repeat(1024 * 1024 - "first\n\nlast".len());
    let text = format!("first\n{middle}\nlast");
    let files = Snapshot::new(vec![(".pdf".into(), text)]).unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, None, None)
        .await
        .unwrap()
        .for_model(&fixture_model(), None)
        .await
        .unwrap();
    for (id, args, expected) in [
        (
            "head",
            json!({"path":"/.pdf","limit":1}),
            "first\n... 2 lines not shown ...",
        ),
        (
            "tail",
            json!({"path":"/.pdf","offset":-1}),
            "... 2 lines not shown ...\nlast",
        ),
    ] {
        let call = ToolCall::from_parts(id, "Read", args).unwrap();
        let result = run(&tools, &call).await.unwrap();
        assert_eq!(result.output, expected);
        assert_eq!(result.reply(1024), ToolReply::text(&call, expected));
    }
}

fn fixture_model() -> runvil_types::ModelDescriptor {
    runvil_types::ModelDescriptor::new(
        runvil_types::ModelId::new("fixture", "model").unwrap(),
        "Fixture",
        None,
        None,
    )
}
