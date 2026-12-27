//! Project filename suggestions for an explicit query in the local composer.
//! This path can only run std/glob under a listing grant. It has no model.

use std::sync::Arc;
use std::sync::LazyLock;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use runvil_plugin::{ToolCallOrigin, ToolContext};
use runvil_types::ToolCaller;
use runvil_vfs::Origin;
use tokio::sync::{Semaphore, oneshot};

use crate::project::{self, Project, Scope};
use crate::{Files, file_registry, load_handlers};

const UNAVAILABLE: &str = "Unable to search files";
// A slow filesystem may still be finishing one synchronous directory read
// after cancellation. Never allow typing to create an unbounded worker pool.
static WORKERS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(2)));

impl Project {
    /// Look up to twelve matching project paths for a local @ mention.
    /// Matches a literal, case-sensitive fragment using Runvil's Glob plugin.
    /// Only virtual paths are returned. No contents are read or sent.
    ///
    /// # Errors
    /// Returns a short error if the folder or plugin is unavailable, a
    /// lookup times out, or the query is too long for a literal search.
    pub async fn mention_files(&self, query: &str) -> Result<Vec<String>, &'static str> {
        let query = query.strip_prefix("./").unwrap_or(query);
        if query.is_empty() || query.contains(['*', '\\', ':']) || !crate::operation::visible(query)
        {
            return Ok(Vec::new());
        }
        if query.len() > 256 {
            return Err(UNAVAILABLE);
        }
        let grant = self.grant(Scope::Listing("/project".into()));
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
                let runtime = tokio::runtime::Handle::current();
                let Some(handlers) = file_registry().and_then(|r| load_handlers(&runtime, r))
                else {
                    return;
                };
                runtime.block_on(async {
                    tokio::select! {
                        biased;
                        () = result.closed() => (),
                        paths = search(grant, &handlers, &query) => { let _ = result.send(paths); }
                    }
                });
            });
            response.await.map_err(|_| UNAVAILABLE)?
        };
        tokio::time::timeout(Duration::from_secs(4), lookup)
            .await
            .map_err(|_| UNAVAILABLE)?
    }
}

async fn search(
    grant: project::Grant,
    handlers: &[crate::Handler],
    query: &str,
) -> Result<Vec<String>, &'static str> {
    let glob = handlers
        .iter()
        .find(|h| h.offer.name == "Glob")
        .ok_or(UNAVAILABLE)?;
    let listing = grant.open().map_err(|_| UNAVAILABLE)?;
    let files = Files {
        access: listing
            .acquire(Origin::new("mentions"))
            .map_err(|_| UNAVAILABLE)?,
        read: AtomicBool::new(false),
        listed: AtomicBool::new(false),
    };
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
            project::directory(path)
                && path
                    .strip_prefix("/project/")
                    .is_some_and(|s| s.contains(query))
        })
        .collect();
    paths.sort_by_key(|path| {
        let name = path.rsplit('/').next().unwrap_or_default();
        (name != query, !name.starts_with(query), path.len())
    });
    Ok(paths.into_iter().take(12).map(str::to_owned).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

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
        let project = Project::new("Local".into(), root);
        assert_eq!(
            project.mention_files("note.txt").await.unwrap(),
            [
                "/project/note.txt",
                "/project/source/note.txt",
                "/project/a note.txt"
            ]
        );
        assert_eq!(
            project.mention_files("./source/no").await.unwrap(),
            ["/project/source/note.txt"]
        );
        for query in [
            "missing", "other*", "NOTE", "contents", "../", ".git", "note\n", "",
        ] {
            assert_eq!(
                project.mention_files(query).await.unwrap(),
                Vec::<String>::new()
            );
        }
        drop(dir);
        assert!(project.mention_files("note").await.is_err());
    }
}
