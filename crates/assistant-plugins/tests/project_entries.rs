//! Project tools and local suggestions must agree on which children are usable.

use assistant_input::Snapshot;
use assistant_plugins::{ThreadPlugins, Tools, mention_files};
use assistant_project::{Preview, Project};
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
    (dir, Project::new(root))
}

async fn tools() -> (tempfile::TempDir, Tools) {
    let (dir, project) = project();
    let tools = ThreadPlugins::default()
        .turn(
            &Snapshot::default(),
            Some(project),
            None,
            &fixture_model(),
            None,
        )
        .await
        .unwrap();
    (dir, tools)
}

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
async fn list_dir_keeps_valid_siblings_of_excluded_directories() {
    let (_dir, tools) = tools().await;
    let call =
        ToolCall::from_parts("list", "ListDir", json!({"target_directory":"/project"})).unwrap();
    let output = run(&tools, &call).await.unwrap().output;
    for name in [".github", "note.rs", ".gitignore", "Résumé [draft].rs"] {
        assert!(output.contains(name), "{output}");
    }
    for excluded in [".GiT", "private", "unsafe", "sample text"] {
        assert!(!output.contains(excluded), "{output}");
    }
}

#[tokio::test]
async fn list_dir_on_workspace_root_shows_temporary_attachments_and_project_mount() {
    let (_dir, project) = project();
    let files = Snapshot::new(vec![
        ("copied.txt".into(), "copy".into()),
        ("file.".into(), "dot".into()),
    ])
    .unwrap();
    let tools = ThreadPlugins::default()
        .turn(&files, Some(project), None, &fixture_model(), None)
        .await
        .unwrap();
    let root_call =
        ToolCall::from_parts("list-root", "ListDir", json!({"target_directory":"/"})).unwrap();
    let root_output = run(&tools, &root_call).await.unwrap().output;
    for name in ["copied.txt", "file.", "project"] {
        assert!(root_output.contains(name), "{root_output}");
    }
    let project_call = ToolCall::from_parts(
        "list-project",
        "ListDir",
        json!({"target_directory":"/project"}),
    )
    .unwrap();
    let project_output = run(&tools, &project_call).await.unwrap().output;
    for excluded in [".GiT", "private", "unsafe", "sample text"] {
        assert!(!project_output.contains(excluded), "{project_output}");
    }
}

#[tokio::test]
async fn blank_components_stay_hidden_even_when_requested_by_exact_path() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    for folder in ["\u{2003}", "Team\u{2003}Notes"] {
        fs::create_dir(root.join(folder)).unwrap();
        fs::write(root.join(folder).join("one  file.txt"), "note").unwrap();
    }
    fs::write(root.join("Team\u{2003}Notes").join("\u{2003}"), "private").unwrap();
    let project = Project::new(root);
    let hidden = "/project/\u{2003}";
    let visible = "/project/Team\u{2003}Notes/one  file.txt";
    let root = project.list_folder("/project").await.unwrap();
    assert_eq!(root.len(), 1);
    assert_eq!(root[0].name, "Team\u{2003}Notes");
    assert_eq!(
        project.preview(visible).await.unwrap(),
        Preview::Text("note".into())
    );
    assert!(project.list_folder(hidden).await.is_err());
    let paths = [
        "/project/\u{2003}/one  file.txt",
        "/project/Team\u{2003}Notes/\u{2003}",
    ];
    for path in paths {
        assert!(project.preview(path).await.is_err());
    }

    let tools = ThreadPlugins::default()
        .turn(
            &Snapshot::default(),
            Some(project),
            None,
            &fixture_model(),
            None,
        )
        .await
        .unwrap();
    let call = |name, args| ToolCall::from_parts("file", name, args).unwrap();
    for path in paths {
        for request in [
            call("Read", json!({"path":path})),
            call("Grep", json!({"path":path,"pattern":"note"})),
        ] {
            let result = run(&tools, &request).await;
            assert!(
                !result.is_ok_and(|result| result.output == "note" || result.output == "private")
            );
        }
    }
    let read = call("Read", json!({"path":visible,"offset":1,"limit":1}));
    assert_eq!(run(&tools, &read).await.unwrap().output, "note");
}

#[tokio::test]
async fn glob_ignores_excluded_children_of_a_selected_subdirectory() {
    let (_dir, tools) = tools().await;
    let args = json!({"target_directory":"/project/src", "glob_pattern":"*.rs"});
    let call = ToolCall::from_parts("find", "Glob", args).unwrap();
    let output = run(&tools, &call).await.unwrap().output;
    assert_eq!(
        output,
        "/project/src/.github/note.rs\n/project/src/Résumé [draft].rs"
    );
}

#[tokio::test]
async fn mentions_keep_working_when_a_sibling_is_not_reviewable() {
    let (_dir, project) = project();
    assert_eq!(
        mention_files(&project, "note.rs").await.unwrap(),
        ["/project/src/.github/note.rs"]
    );
    assert_eq!(
        mention_files(&project, ".gitignore").await.unwrap(),
        ["/project/src/.gitignore"]
    );
    assert_eq!(
        mention_files(&project, "private").await.unwrap(),
        Vec::<String>::new()
    );
}

#[tokio::test]
async fn grep_reports_only_searchable_entries() {
    let (_dir, tools) = tools().await;
    let args = json!({"path":"/project", "pattern":"sample", "output_mode":"files_with_matches"});
    let call = ToolCall::from_parts("search", "Grep", args).unwrap();
    let text = run(&tools, &call).await.unwrap().output;
    assert_eq!(
        text,
        "/project/src/.github/note.rs\n/project/src/.gitignore\n/project/src/Résumé [draft].rs"
    );
}

fn fixture_model() -> runvil_types::ModelDescriptor {
    runvil_types::ModelDescriptor::new(
        runvil_types::ModelId::new("fixture", "model").unwrap(),
        "Fixture",
        None,
        None,
    )
}
