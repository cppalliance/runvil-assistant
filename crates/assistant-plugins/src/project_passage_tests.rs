use std::fs;

use runvil_types::{ToolCall, ToolReply};
use serde_json::json;

use crate::{Operation, Project, Snapshot, ThreadPlugins};

const SEARCH: &str = "SearchProjectFile";
const NOTE: &str = "/project/note.txt";

fn search(path: &str, query: &str) -> ToolCall {
    ToolCall::from_parts("s", SEARCH, json!({"path": path, "query": query})).unwrap()
}

#[tokio::test]
async fn search_only_the_file_named_in_the_review_at_dispatch_time() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    fs::write(root.join("other.txt"), "otter neighbor secret").unwrap();
    let snapshot =
        Snapshot::new(vec![("note.txt".into(), "otter attachment secret".into())]).unwrap();
    let project = Project::new("Chosen".into(), root.clone());
    let plugins = ThreadPlugins::default();
    let tools = plugins.turn(&snapshot, Some(project)).await.unwrap();
    let call = search(NOTE, "otter");
    assert!(matches!(
        tools.describe(&call),
        Some(Operation::SearchProjectFile { project, path, query })
            if project == "Chosen" && path == NOTE && query == "otter"
    ));

    // The file need not exist until the user approves the operation.
    fs::write(root.join("note.txt"), "otter eats fish").unwrap();
    let result = tools.run(&call).await.unwrap();
    let expected = "Characters 1–15\notter eats fish";
    assert_eq!(result.output, expected);
    assert_eq!(result.reply(256), ToolReply::text(&call, expected));
    assert_eq!(
        fs::read_to_string(root.join("note.txt")).unwrap(),
        "otter eats fish"
    );

    let mut attachment = search(NOTE, "otter");
    attachment.name = "SearchAttachment".into();
    assert!(tools.describe(&attachment).is_none());
    assert!(tools.run(&attachment).await.is_err());
    assert!(tools.run(&search("/note.txt", "otter")).await.is_err());

    fs::write(root.join("note.txt"), "replaced").unwrap();
    assert_eq!(
        tools.run(&call).await.unwrap().output,
        "No matching passages."
    );
    let outside = plugins.turn(&snapshot, None).await.unwrap();
    assert!(!outside.offers().iter().any(|offer| offer.name == SEARCH));
    assert!(outside.run(&call).await.is_err());
    let mut local = search("/note.txt", "otter");
    local.name = "SearchAttachment".into();
    assert_eq!(
        outside.run(&local).await.unwrap().output,
        "Characters 1–23\notter attachment secret"
    );
}

#[tokio::test]
async fn reject_ambiguous_paths_and_unreviewable_arguments_before_dispatch() {
    let dir = tempfile::tempdir().unwrap();
    let project = Project::new("Chosen".into(), dir.path().canonicalize().unwrap());
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project))
        .await
        .unwrap();
    let offer = tools
        .offers()
        .iter()
        .find(|offer| offer.name == SEARCH)
        .unwrap();
    assert_eq!(offer.input_schema["additionalProperties"], false);
    assert!(
        !tools
            .offers()
            .iter()
            .any(|offer| offer.name == "SearchAttachment")
    );
    for path in [
        "/project",
        "/project/.git/config",
        "/project/../note.txt",
        "/project/docs/.GiT/config",
        "/project//note.txt",
        "/project/note.txt.",
        "/project/note.txt:stream",
        "/project/note\n.txt",
        "/project/\u{202e}note.txt",
    ] {
        assert!(tools.describe(&search(path, "otter")).is_none(), "{path:?}");
    }
    for query in [" ", "one\ntwo", "a\u{202e}b", &"x".repeat(4097)] {
        assert!(tools.describe(&search(NOTE, query)).is_none());
    }
    let mut extra = search(NOTE, "otter");
    extra.arguments.insert("top_k".into(), json!(100));
    assert!(tools.describe(&extra).is_none());
}

#[tokio::test]
async fn approved_search_refuses_directories_aliases_and_oversized_files() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    fs::create_dir(root.join("docs")).unwrap();
    fs::write(root.join("docs").join("note.txt"), "otter secret").unwrap();
    fs::write(root.join("binary"), b"otter\0secret").unwrap();
    fs::write(root.join("large"), vec![b'x'; 1_048_577]).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(root.join("docs"), root.join("alias")).unwrap();
    let project = Project::new("Chosen".into(), root);
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project))
        .await
        .unwrap();
    let direct = search("/project/docs/note.txt", "otter");
    assert_eq!(
        tools.run(&direct).await.unwrap().output,
        "Characters 1–12\notter secret"
    );
    for path in [
        "/project/docs",
        "/project/binary",
        "/project/large",
        #[cfg(unix)]
        "/project/alias/note.txt",
    ] {
        let call = search(path, "otter");
        assert!(tools.describe(&call).is_some());
        assert!(tools.run(&call).await.is_err(), "{path}");
    }
}
