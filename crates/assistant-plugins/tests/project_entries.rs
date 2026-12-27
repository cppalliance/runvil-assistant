//! Project tools and local suggestions must agree on which children are usable.

use assistant_plugins::{Operation, Project, Snapshot, ThreadPlugins, Tools};
use runvil_types::ToolCall;
use serde_json::json;
use std::fs;

fn project() -> (tempfile::TempDir, Project) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    for folder in [".GiT", "unsafe\u{202e}", ".github"] {
        fs::create_dir_all(root.join("src").join(folder)).unwrap();
    }
    for file in [
        ".GiT/private.rs",
        "unsafe\u{202e}/private.rs",
        "private\u{202e}.rs",
        ".github/note.rs",
        ".gitignore",
        "Résumé [draft].rs",
    ] {
        fs::write(root.join("src").join(file), "sample text").unwrap();
    }
    (dir, Project::new("Example".into(), root))
}

async fn tools() -> (tempfile::TempDir, Tools) {
    let (dir, project) = project();
    let tools = ThreadPlugins::default()
        .turn(&Snapshot::default(), Some(project))
        .await
        .unwrap();
    (dir, tools)
}

#[tokio::test]
async fn list_dir_keeps_valid_siblings_of_excluded_directories() {
    let (_dir, tools) = tools().await;
    let call =
        ToolCall::from_parts("list", "ListDir", json!({"target_directory":"/project"})).unwrap();
    let output = tools.run(&call).await.unwrap().output;
    for name in [".github", "note.rs", ".gitignore", "Résumé [draft].rs"] {
        assert!(output.contains(name), "{output}");
    }
    for excluded in [".GiT", "private", "unsafe", "sample text"] {
        assert!(!output.contains(excluded), "{output}");
    }
}

#[tokio::test]
async fn listing_markers_round_trip_with_exact_review_and_scope() {
    let (dir, project) = project();
    for folder in ["My Folder", "My Folder Other", "My%20Folder"] {
        fs::create_dir(dir.path().join(folder)).unwrap();
        fs::write(dir.path().join(folder).join("note.txt"), "private").unwrap();
    }
    let files = Snapshot::new(vec![("project".into(), "copy".into())]).unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, Some(project))
        .await
        .unwrap();
    let listing = |name: &str, path: &str| {
        let mut args = json!({"target_directory":path});
        if name == "Glob" {
            args["glob_pattern"] = json!("*.txt");
        }
        ToolCall::from_parts("list", name, args).unwrap()
    };
    let tree = tools
        .run(&listing("ListDir", "/project"))
        .await
        .unwrap()
        .output;
    assert!(tree.starts_with("/project/\n") && tree.contains("My Folder/"));
    for name in ["ListDir", "Glob"] {
        for root in ["/project", "/project/My Folder"] {
            let marked = format!("{root}/");
            let request = listing(name, &marked);
            assert!(matches!(
                tools.review(&request),
                Ok(Operation::ListDir { path, .. } | Operation::Glob { path, .. }) if path == root
            ));
            let result = tools.run(&request).await.unwrap().output;
            assert_eq!(request.arguments["target_directory"], marked);
            assert_eq!(
                result,
                tools.run(&listing(name, root)).await.unwrap().output
            );
            assert!(!result.contains("private") && !result.contains("copy"));
            if root != "/project" {
                assert!(result.contains("note.txt"));
                assert!(!result.contains("Other") && !result.contains("%20"));
            }
        }
        for invalid in [
            "/",
            "//",
            "/project//",
            "/project//src/",
            "/project/src//",
            "/project/./",
            "/project/src/../",
            "/project/.GiT/",
            "/project/src /",
            &format!("/project/{}/", "x".repeat(4087)),
            r"C:\My Folder\",
        ] {
            assert!(
                tools.review(&listing(name, invalid)).is_err(),
                "{name} {invalid}"
            );
        }
        assert!(
            tools
                .run(&listing(name, "/project/My Folder/note.txt/"))
                .await
                .is_err()
        );
    }
    let copy = ToolCall::from_parts("read", "Read", json!({"path":"/project"})).unwrap();
    assert_eq!(tools.run(&copy).await.unwrap().output, "copy");
}

#[tokio::test]
async fn directory_markers_never_change_a_file_request_or_ambiguous_search() {
    let (_dir, project) = project();
    let files = Snapshot::new(vec![
        ("project".into(), "copy".into()),
        ("note.txt".into(), "text".into()),
    ])
    .unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, Some(project))
        .await
        .unwrap();
    for (name, mut args) in [
        ("Read", json!({})),
        ("SearchProjectFile", json!({"query":"text"})),
        ("SearchAttachment", json!({"query":"text"})),
        ("Grep", json!({"pattern":"text"})),
    ] {
        for path in [
            "/project/",
            "/project/src/",
            "/project/src/note.txt/",
            "/note.txt/",
        ] {
            args["path"] = json!(path);
            let request = ToolCall::from_parts("file", name, args.clone()).unwrap();
            assert!(tools.review(&request).is_err(), "{name} {path}");
        }
    }
}

#[tokio::test]
async fn glob_ignores_excluded_children_of_a_selected_subdirectory() {
    let (_dir, tools) = tools().await;
    let args = json!({"target_directory":"/project/src", "glob_pattern":"*.rs"});
    let call = ToolCall::from_parts("find", "Glob", args).unwrap();
    let output = tools.run(&call).await.unwrap().output;
    assert_eq!(
        output,
        "/project/src/.github/note.rs\n/project/src/Résumé [draft].rs"
    );
}

#[tokio::test]
async fn mentions_keep_working_when_a_sibling_is_not_reviewable() {
    let (_dir, project) = project();
    assert_eq!(
        project.mention_files("note.rs").await.unwrap(),
        ["/project/src/.github/note.rs"]
    );
    assert_eq!(
        project.mention_files(".gitignore").await.unwrap(),
        ["/project/src/.gitignore"]
    );
    assert_eq!(
        project.mention_files("private").await.unwrap(),
        Vec::<String>::new()
    );
}

#[tokio::test]
async fn grep_reports_only_searchable_entries() {
    let (_dir, tools) = tools().await;
    let args = json!({"path":"/project", "pattern":"sample", "output_mode":"files_with_matches"});
    let call = ToolCall::from_parts("search", "Grep", args).unwrap();
    let text = tools.run(&call).await.unwrap().output;
    assert_eq!(
        text,
        "/project/src/.github/note.rs\n/project/src/.gitignore\n/project/src/Résumé [draft].rs"
    );
}

#[tokio::test]
async fn shell_can_still_list_its_own_temporary_project_directory() {
    let (_dir, tools) = tools().await;
    let script = "mkdir /project; mkdir /project/.GiT; ls -a /project";
    let call = ToolCall::from_parts("shell", "Shell", json!({"command":script})).unwrap();
    let result = tools.run(&call).await.unwrap();
    assert_eq!(result.exit_code, Some(0));
    assert!(result.output.contains(".GiT"));
    assert!(!result.output.contains("src"));
}
