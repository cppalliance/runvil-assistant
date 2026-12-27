//! Read results as seen by activity and the model.

use assistant_plugins::{Project, Snapshot, ThreadPlugins};
use runvil_types::{ToolCall, ToolReply};
use serde_json::json;

#[tokio::test]
async fn temporary_reads_reject_aliases_before_review() {
    let files = Snapshot::new(vec![
        ("note.txt".into(), "selected".into()),
        ("other.txt".into(), "sibling".into()),
    ])
    .unwrap();
    let tools = ThreadPlugins::default().turn(&files, None).await.unwrap();
    for path in [
        "/note.txt/../other.txt",
        r"/note.txt\..\other.txt",
        "/",
        "//other.txt",
        "/other.txt/",
        "/./other.txt",
        "/nested//note.txt",
        "/nested/./note.txt",
        "/nested/..",
    ] {
        let call = ToolCall::from_parts("read", "Read", json!({"path":path})).unwrap();
        assert!(tools.describe(&call).is_none(), "{path}");
        assert!(tools.run(&call).await.is_err(), "{path}");
    }
}

#[tokio::test]
async fn exact_temporary_reads_keep_copies_and_new_shell_files_separate_from_disk() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("missing.txt"), "project only").unwrap();
    let project = Project::new("Test".into(), dir.path().canonicalize().unwrap());
    let files = Snapshot::new(vec![
        ("project".into(), "copy".into()),
        ("aux".into(), "auxiliary".into()),
        ("file.".into(), "dot".into()),
        ("draft [v2].txt".into(), "draft".into()),
    ])
    .unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, Some(project))
        .await
        .unwrap();
    let shell = ToolCall::from_parts(
        "prepare",
        "Shell",
        json!({"command":"mkdir /nested && printf result > /nested/answer.txt"}),
    )
    .unwrap();
    assert_eq!(tools.run(&shell).await.unwrap().exit_code, Some(0));
    let read = |path: &str| ToolCall::from_parts("read", "Read", json!({"path":path})).unwrap();
    for (path, expected) in [
        ("/project", "copy"),
        ("/aux", "auxiliary"),
        ("/file.", "dot"),
        ("/draft [v2].txt", "draft"),
        ("/nested/answer.txt", "result"),
        ("/project/missing.txt", "project only"),
    ] {
        assert_eq!(
            tools.run(&read(path)).await.unwrap().output,
            expected,
            "{path}"
        );
    }
    let missing = read("/missing.txt");
    assert!(tools.describe(&missing).is_some());
    assert!(tools.run(&missing).await.is_err());
}

#[tokio::test]
async fn oversized_whole_read_fails_but_a_range_and_literal_diagnostic_succeed() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let file = root.join("large.log");
    let mut bytes = b"first line\n".to_vec();
    bytes.resize(16 * 1024 * 1024 + 1, b'x');
    std::fs::write(&file, bytes).unwrap();
    let project = Project::new("Sample".into(), root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project))
        .await
        .unwrap();
    let path = "/project/large.log";
    let read = |id: &str| ToolCall::from_parts(id, "Read", json!({"path":path})).unwrap();
    let message = tools
        .run(&read("whole"))
        .await
        .err()
        .expect("oversized read");
    assert!(
        message.contains("offset") && message.contains("limit"),
        "{message}"
    );

    let range =
        ToolCall::from_parts("range", "Read", json!({"path":path, "offset":1, "limit":1})).unwrap();
    let selected = tools.run(&range).await.unwrap();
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
    let result = tools.run(&call).await.unwrap();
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
    let project = Project::new("Sample".into(), root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project))
        .await
        .unwrap();
    let path = "/project/large.PdF";
    for (id, args) in [
        ("range", json!({"path":path,"offset":1,"limit":1})),
        ("whole", json!({"path":path})),
    ] {
        let call = ToolCall::from_parts(id, "Read", args).unwrap();
        assert_eq!(
            tools.run(&call).await.err(),
            Some("This PDF is too large to read. Choose a smaller PDF or share a text excerpt.")
        );
    }

    std::fs::write(file, []).unwrap();
    let call = ToolCall::from_parts("empty", "Read", json!({"path":path,"limit":1})).unwrap();
    assert_eq!(tools.run(&call).await.unwrap().output, "File is empty.");
}

#[tokio::test]
async fn explicit_ranges_can_fill_a_complete_scan_block() {
    // Exactly one 1 MiB block. The next block tells the plugin it reached EOF.
    // A dotfile named .pdf has no extension and uses the text scanner.
    let middle = "x".repeat(1024 * 1024 - "first\n\nlast".len());
    let text = format!("first\n{middle}\nlast");
    let files = Snapshot::new(vec![(".pdf".into(), text)]).unwrap();
    let tools = ThreadPlugins::default().turn(&files, None).await.unwrap();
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
        let result = tools.run(&call).await.unwrap();
        assert_eq!(result.output, expected);
        assert_eq!(result.reply(1024), ToolReply::text(&call, expected));
    }
}
