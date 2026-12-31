//! Project filename suggestions for an explicit query in the local composer.
//! Only listing grants are used. No model is involved.

use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::LazyLock;
use std::time::Duration;

use assistant_project::{Project, is_directory, is_visible, visible_child};
use runvil_host::plugin::ToolContext;
use runvil_host::vfs::{Entry, FileType, Origin};
use runvil_types::{ToolCallOrigin, ToolCaller};
use tokio::sync::{Semaphore, oneshot};

use crate::{Files, plugins};

const UNAVAILABLE: &str = "Unable to search files";
const MAX_MATCHES: usize = 12;
// A slow filesystem may still be finishing one synchronous directory read
// after cancellation. Never allow typing to create an unbounded worker pool.
static WORKERS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(2)));

/// Look up to twelve matching project paths for a local `@` mention.
/// A path under `/project/` looks up a name prefix in one folder. Other queries
/// match a literal, case-sensitive fragment using Runvil's Glob plugin.
/// Only virtual paths are returned. No contents are read or sent.
///
/// # Errors
/// Returns a short error if the folder or plugin is unavailable, a
/// lookup times out, or the query is too long for a literal search.
pub async fn mention_files(project: &Project, query: &str) -> Result<Vec<String>, &'static str> {
    let absolute = query.starts_with("/project/");
    let query = query.strip_prefix("./").unwrap_or(query);
    if query.is_empty() || query.contains(['*', '\\', ':']) || !is_visible(query) {
        return Ok(Vec::new());
    }
    // An explicit virtual path already names the parent. Use its typed
    // entries so unrelated matches cannot fill the Glob result first.
    if absolute && let Some((folder, prefix)) = query.rsplit_once('/') {
        if !is_directory(folder) || matches!(prefix, "." | "..") {
            return Ok(Vec::new());
        }
        let entries = project
            .list_entries(folder)
            .await
            .map_err(|_| UNAVAILABLE)?;
        return Ok(matching_paths(folder, prefix, entries));
    }
    if query.len() > 256 {
        return Err(UNAVAILABLE);
    }
    let project = project.clone();
    let query = query.to_owned();
    let (mut result, response) = oneshot::channel();
    let lookup = async {
        let permit = Arc::clone(&WORKERS)
            .acquire_owned()
            .await
            .map_err(|_| UNAVAILABLE)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            if result.is_closed() {
                return;
            }
            tokio::runtime::Handle::current().block_on(async {
                tokio::select! {
                    biased;
                    () = result.closed() => (),
                    paths = search(&project, &query) => { let _ = result.send(paths); }
                }
            });
        });
        response.await.map_err(|_| UNAVAILABLE)?
    };
    tokio::time::timeout(Duration::from_secs(4), lookup)
        .await
        .map_err(|_| UNAVAILABLE)?
}

fn matching_paths(folder: &str, prefix: &str, entries: Vec<Entry>) -> Vec<String> {
    // The tree must show every child. Suggestions only need the
    // first twelve files in the same case-insensitive order.
    let mut names = BTreeSet::new();
    for entry in entries {
        if entry.stat.file_type == FileType::File
            && entry.name.starts_with(prefix)
            && visible_child(folder, &entry)
        {
            names.insert((entry.name.to_lowercase(), entry.name));
            if names.len() > MAX_MATCHES {
                names.pop_last();
            }
        }
    }
    names
        .into_iter()
        .map(|(_, name)| format!("{folder}/{name}"))
        .collect()
}

async fn search(project: &Project, query: &str) -> Result<Vec<String>, &'static str> {
    let glob = plugins::mention_handler().await.map_err(|_| UNAVAILABLE)?;
    let listing = project.open_listing("/project").map_err(|_| UNAVAILABLE)?;
    let files = Files(
        listing
            .acquire(Origin::new("mentions"))
            .map_err(|_| UNAVAILABLE)?,
    );
    // The UI issues this call. Use the plugin's structured error channel.
    let origin = ToolCallOrigin::new("mentions", ToolCaller::Script);
    let context = ToolContext::new(&glob.id, &origin, &files);
    let args =
        serde_json::json!({"target_directory": "/project", "glob_pattern": format!("*{query}*")});
    let output = glob
        .pack
        .call(context, args)
        .await
        .map_err(|_| UNAVAILABLE)?;
    // std/glob emits absolute virtual paths, one per line, skipping names
    // containing control characters. Never offer a status or truncation line.
    let mut paths: Vec<_> = output
        .text()
        .lines()
        .filter(|path| {
            is_directory(path)
                && path
                    .strip_prefix("/project/")
                    .is_some_and(|s| s.contains(query))
        })
        .collect();
    paths.sort_by_key(|path| {
        let name = path.rsplit('/').next().unwrap_or_default();
        (name != query, !name.starts_with(query), path.len())
    });
    Ok(paths
        .into_iter()
        .take(MAX_MATCHES)
        .map(str::to_owned)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[tokio::test]
    async fn prefix_results_stay_sorted_in_oversized_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let project = Project::new(root.clone());
        for i in 0..985 {
            fs::write(root.join(format!("other-{i}")), "").unwrap();
        }
        for i in 0..11 {
            fs::write(root.join(format!("Guide-x-{i:02}")), "").unwrap();
        }
        for name in ["Guide", "Guide-B", "Guide-a"] {
            fs::write(root.join(name), "private").unwrap();
        }
        fs::create_dir(root.join("Guide-folder")).unwrap();
        assert_eq!(project.list_folder("/project").await.unwrap().len(), 1000);
        fs::write(root.join(".GiT"), "metadata").unwrap();
        assert!(project.list_folder("/project").await.is_err());

        let matches = mention_files(&project, "/project/Guide").await.unwrap();
        assert_eq!(matches.len(), 12);
        assert_eq!(
            &matches[..3],
            ["/project/Guide", "/project/Guide-a", "/project/Guide-B"]
        );
        assert_eq!(matches[11], "/project/Guide-x-08");
        assert_eq!(
            mention_files(&project, "/project/Guide-x-10")
                .await
                .unwrap(),
            ["/project/Guide-x-10"]
        );
        assert_eq!(
            mention_files(&project, "/project/.GiT").await.unwrap(),
            Vec::<String>::new()
        );
    }

    #[tokio::test]
    async fn absolute_prefix_searches_only_one_project_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for path in [
            "Team Notes",
            "Team Notes/nested",
            "Team Notes/.GiT",
            "Other",
        ] {
            fs::create_dir(root.join(path)).unwrap();
        }
        for file in [
            "Team Notes/Guide.md",
            "Team Notes/A Guide.md",
            "Team Notes/nested/Guide.md",
            "Other/Guide.md",
            "Team Notes/.GiT/Guide.md",
        ] {
            fs::write(root.join(file), "not shared").unwrap();
        }
        let project = Project::new(root.clone());
        for query in ["/project/Team Notes/Gui", "/project/Team Notes/Guide.md"] {
            assert_eq!(
                mention_files(&project, query).await.unwrap(),
                ["/project/Team Notes/Guide.md"]
            );
        }
        for query in [
            "/project//Guide",
            "/project/Team Notes/../Guide",
            "/project/Team Notes/.GiT/G",
            "/project/Team Notes/guide",
            "/project/Team Notes/nested",
            "/project/Team Notes/*",
        ] {
            assert!(
                mention_files(&project, query).await.unwrap().is_empty(),
                "{query}"
            );
        }
        for i in 0..15 {
            fs::write(root.join(format!("file-{i:02}.txt")), "").unwrap();
        }
        assert_eq!(
            mention_files(&project, "/project/file")
                .await
                .unwrap()
                .len(),
            12
        );
    }

    #[tokio::test]
    async fn paths_only_under_the_selected_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("source")).unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        for path in [
            "note.txt",
            "source/note.txt",
            ".git/note.txt",
            "a note.txt",
            "other.txt",
        ] {
            fs::write(root.join(path), "do not share note contents").unwrap();
        }
        let project = Project::new(root);
        assert_eq!(
            mention_files(&project, "note.txt").await.unwrap(),
            [
                "/project/note.txt",
                "/project/source/note.txt",
                "/project/a note.txt"
            ]
        );
        assert_eq!(
            mention_files(&project, "./source/no").await.unwrap(),
            ["/project/source/note.txt"]
        );
        for query in [
            "missing", "other*", "NOTE", "contents", "../", ".git", "note\n", "",
        ] {
            assert_eq!(
                mention_files(&project, query).await.unwrap(),
                Vec::<String>::new()
            );
        }
        drop(dir);
        assert!(mention_files(&project, "note").await.is_err());
    }

    #[tokio::test]
    async fn long_absolute_prefix_succeeds_while_oversized_literal_query_fails() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let segment = "nested-folder-segment-0123456789-abcdefghij";
        let mut disk = root.clone();
        let mut virtual_dir = String::from("/project");
        for i in 0..7 {
            let part = format!("{segment}-{i}");
            disk.push(&part);
            virtual_dir.push('/');
            virtual_dir.push_str(&part);
        }
        fs::create_dir_all(&disk).unwrap();
        fs::write(disk.join("target.txt"), "found").unwrap();
        let expected = format!("{virtual_dir}/target.txt");
        assert!(expected.len() > 256);

        let project = Project::new(root);
        let query = format!("{virtual_dir}/tar");
        assert!(query.len() > 256);
        assert_eq!(mention_files(&project, &query).await.unwrap(), [expected]);
        assert_eq!(
            mention_files(&project, &"a".repeat(257)).await,
            Err(UNAVAILABLE)
        );
    }
}
