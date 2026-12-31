//! Direct children of one folder expanded in the local project panel.

use runvil_host::vfs::{Entry, FileType, Origin};

use crate::project::{self, Project, Scope};

const MAX_ENTRIES: usize = 1_000;
const TOO_LARGE: &str = "This folder has more than 1,000 entries. Choose a smaller folder.";
const UNAVAILABLE: &str = "Could not list this folder. Check the project and path.";

/// A direct child of the requested project folder.
#[derive(Debug, PartialEq, Eq)]
pub struct FolderEntry {
    /// Display name without any parent path.
    pub name: String,
    /// True for an expandable folder and false for a regular file.
    pub directory: bool,
}

impl Project {
    /// List the direct children of `/project` or a slash-separated folder
    /// below it. Folders sort first. Links, unsafe names and `.git` are hidden.
    /// This local operation grants no access to file contents.
    ///
    /// ```
    /// # #[tokio::main(flavor = "current_thread")]
    /// # async fn main() -> Result<(), Box<dyn std::error::Error>> {
    /// # let root = tempfile::tempdir()?;
    /// # std::fs::create_dir(root.path().join("src"))?;
    /// # let project = assistant_project::Project::new(root.path().canonicalize()?);
    /// let entries = project.list_folder("/project").await?;
    /// assert!(entries.iter().any(|entry| entry.name == "src" && entry.directory));
    /// # Ok(())
    /// # }
    /// ```
    ///
    /// # Errors
    /// Returns an error for invalid or unavailable folders, timeouts and
    /// folders with more than 1,000 entries, including hidden entries.
    pub async fn list_folder(&self, path: &str) -> Result<Vec<FolderEntry>, &'static str> {
        self.with_listing(path, children).await
    }

    /// Read raw, unfiltered directory entries for `path` through a listing-only
    /// grant without [`Self::list_folder`]'s 1,000-entry limit. Callers that
    /// display or traverse results should filter them with [`visible_child`].
    ///
    /// # Errors
    /// Returns an error for invalid or unavailable folders or timeouts.
    pub async fn list_entries(&self, path: &str) -> Result<Vec<Entry>, &'static str> {
        self.with_listing(path, |_, entries| Ok(entries)).await
    }

    pub(super) async fn with_listing<T: Send + 'static>(
        &self,
        path: &str,
        select: impl FnOnce(&str, Vec<Entry>) -> Result<T, &'static str> + Send + 'static,
    ) -> Result<T, &'static str> {
        if !project::directory(path) {
            return Err(UNAVAILABLE);
        }
        let path = path.to_owned();
        let grant = self.grant(Scope::Listing(path.clone()));
        project::local(move || {
            let folder = grant.open()?;
            let access = folder
                .acquire(Origin::new("project-panel"))
                .map_err(|_| UNAVAILABLE)?;
            select(&path, access.list(&path).map_err(|_| UNAVAILABLE)?)
        })
        .await
    }
}

/// Whether a directory entry may be shown or traversed under `path`.
///
/// Only accepts `/project` or a canonical virtual folder under `/project`
/// without a trailing slash; other paths such as `/` or `/project/` return
/// `false`.
#[must_use]
pub fn visible_child(path: &str, entry: &Entry) -> bool {
    matches!(entry.stat.file_type, FileType::File | FileType::Directory)
        && !entry.name.contains('/')
        && project::document(&format!("{path}/{}", entry.name))
}

fn children(path: &str, entries: Vec<Entry>) -> Result<Vec<FolderEntry>, &'static str> {
    // Runvil returns one complete directory. Do not present a partial tree.
    if entries.len() > MAX_ENTRIES {
        return Err(TOO_LARGE);
    }
    let mut result = Vec::new();
    for entry in entries {
        if visible_child(path, &entry) {
            result.push(FolderEntry {
                name: entry.name,
                directory: entry.stat.file_type == FileType::Directory,
            });
        }
    }
    result.sort_by_cached_key(|entry| (!entry.directory, entry.name.to_lowercase()));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use runvil_host::vfs::Stat;

    use super::*;

    #[tokio::test]
    async fn expanding_one_folder_returns_only_its_direct_children() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for folder in ["src/.git", "src/Zoo", "src/docs", "src/目次"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        for file in [
            "other",
            "src/A.txt",
            "src/brief.md",
            "src/docs/nested",
            "src/.git/config",
        ] {
            fs::write(root.join(file), b"private").unwrap();
        }
        let project = Project::new(root);
        let items = project.list_folder("/project/src").await.unwrap();
        let names: Vec<_> = items
            .iter()
            .map(|e| (e.name.as_str(), e.directory))
            .collect();
        assert_eq!(
            names,
            [
                ("docs", true),
                ("Zoo", true),
                ("目次", true),
                ("A.txt", false),
                ("brief.md", false),
            ]
        );
        assert_eq!(
            project.list_folder("/project/src/Zoo").await.unwrap(),
            Vec::<FolderEntry>::new()
        );
        assert_eq!(project.list_folder("/project").await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn invalid_paths_files_and_unavailable_projects_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join("file"), b"private").unwrap();
        let project = Project::new(root);
        for path in [
            "/",
            "/project/",
            "/project/..",
            "/project/./",
            "relative",
            "/project//file",
            "/project/C:/dir",
            "/project/a\\b",
            "/project/.git",
            "/project/.GIT",
            "/project/file",
            "/project/missing",
            "/project/\u{202e}file",
        ] {
            assert!(project.list_folder(path).await.is_err(), "{path}");
        }
        dir.close().unwrap();
        assert!(project.list_folder("/project").await.is_err());
    }

    #[test]
    fn filter_links_special_nodes_and_unsafe_display_names() {
        let file = Stat::new(FileType::File, 0);
        let mut entries: Vec<_> = [
            "",
            "..",
            ".GiT",
            "a/b",
            "a\\b",
            "a:",
            "a.",
            "end ",
            "a\nb",
            "a\u{202e}b",
        ]
        .into_iter()
        .map(|name| Entry::new(name, file.clone()))
        .collect();
        entries.push(Entry::new("link", Stat::new(FileType::Symlink, 0)));
        entries.push(Entry::new("pipe", Stat::new(FileType::Fifo, 0)));
        assert_eq!(
            children("/project", entries).unwrap(),
            Vec::<FolderEntry>::new()
        );
    }

    #[test]
    fn visible_child_only_accepts_canonical_project_folders() {
        let entry = Entry::new("note.txt", Stat::new(FileType::File, 0));
        assert!(visible_child("/project", &entry));
        assert!(visible_child("/project/src", &entry));
        assert!(!visible_child("/", &entry));
        assert!(!visible_child("/project/", &entry));
    }

    #[test]
    fn oversized_folders_never_look_like_partial_success() {
        let file = Entry::new("note", Stat::new(FileType::File, 0));
        let entries = vec![file; MAX_ENTRIES + 1];
        assert_eq!(children("/project", entries), Err(TOO_LARGE));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn aliases_are_neither_offered_nor_expandable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("real")).unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("alias")).unwrap();
        let project = Project::new(root);
        assert_eq!(project.list_folder("/project").await.unwrap().len(), 1);
        assert!(project.list_folder("/project/alias").await.is_err());
    }
}
