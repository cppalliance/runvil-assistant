//! One folder chosen in the desktop. The UI and approved tools each open
//! a grant scoped to the requested operation.

use std::path::PathBuf;
use std::time::Duration;

use runvil_host::vfs::{Op, Policy, RealBackend, Verdict, VfsPath, VfsRef, Writability};
use tokio::sync::Semaphore;

const UNAVAILABLE: &str =
    "The requested project path is unavailable. Check the path and try again.";
const FILTERS_NEED_DIRECTORY: &str =
    "Grep filters require a project directory. Omit glob and type to search a single file.";

// A timed-out synchronous filesystem call can still be running. Keep the
// permit on the worker until it exits, even if the UI closes the panel.
pub(super) async fn local<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    static WORKERS: Semaphore = Semaphore::const_new(2);
    tokio::time::timeout(Duration::from_secs(4), async {
        let permit = WORKERS.acquire().await.map_err(|_| UNAVAILABLE)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            work()
        })
        .await
        .map_err(|_| UNAVAILABLE)?
    })
    .await
    .map_err(|_| "The project took too long to respond. Try again.")?
}

/// The project's user-visible label and its canonical local directory.
/// Only the label can appear in the approval. Neither goes to the model.
pub struct Project {
    name: String,
    root: PathBuf,
}

impl Project {
    /// Associate the registered folder with a chat. The host must supply
    /// the canonical directory returned when the user picked it.
    #[must_use]
    pub fn new(name: String, root: PathBuf) -> Self {
        Self { name, root }
    }

    /// Whether a folder name can identify the project in a tool approval.
    /// Natural right-to-left text is allowed. Control characters and
    /// explicit direction overrides can hide or reorder the approval.
    #[must_use]
    pub fn supports_label(name: &str) -> bool {
        !name.trim().is_empty() && crate::operation::visible(name)
    }

    pub(super) fn can_review(&self) -> bool {
        Self::supports_label(&self.name)
    }

    pub(super) fn review_label(&self) -> Option<String> {
        self.can_review().then(|| self.name.clone())
    }

    pub(super) fn grant(&self, scope: Scope) -> Grant {
        Grant {
            root: self.root.clone(),
            scope,
        }
    }
}

pub(super) struct Grant {
    root: PathBuf,
    scope: Scope,
}

pub(super) enum Scope {
    File(String),
    Listing(String),
    Search(String),
    FilteredSearch(String),
}

pub(super) fn directory(path: &str) -> bool {
    path == "/project" || document(path)
}

// Syntactic check only. The filesystem is examined after approval.
pub(super) fn document(path: &str) -> bool {
    if path.len() > 4096 {
        return false;
    }
    path.strip_prefix("/project/").is_some_and(|relative| {
        relative.split('/').all(|part| {
            Project::supports_label(part)
                && !matches!(part, "." | "..")
                && !part.eq_ignore_ascii_case(".git")
                && !part.contains(['\\', ':'])
                && !part.ends_with([' ', '.'])
        })
    })
}

impl Grant {
    // Reject an alias for a different file or subtree before opening it.
    fn canonical_target(&self, path: &str) -> Result<PathBuf, &'static str> {
        let mut target = self.root.clone();
        target.extend(path.split('/').skip(2));
        if target.canonicalize().map_err(|_| UNAVAILABLE)? != target {
            return Err(UNAVAILABLE);
        }
        Ok(target)
    }

    pub(super) fn open(self) -> Result<VfsRef, &'static str> {
        let missing = "The project folder is unavailable. Reopen it and try again.";
        let path = match &self.scope {
            Scope::File(path) if document(path) => path,
            Scope::Listing(path) | Scope::Search(path) | Scope::FilteredSearch(path)
                if directory(path) =>
            {
                path
            }
            _ => return Err(UNAVAILABLE),
        };
        if !self.root.is_dir() || !self.root.canonicalize().is_ok_and(|path| path == self.root) {
            return Err(missing);
        }
        let (mount, root) = if path == "/project" {
            ("/project", self.root)
        } else {
            let target = self.canonical_target(path)?;
            let kind = target
                .symlink_metadata()
                .map_err(|_| UNAVAILABLE)?
                .file_type();
            match &self.scope {
                // Runvil applies glob and type only when walking a directory.
                // Refuse a named file before granting access to its contents.
                Scope::FilteredSearch(_) if kind.is_file() => return Err(FILTERS_NEED_DIRECTORY),
                Scope::File(_) | Scope::Search(_) if kind.is_file() => ("/project", self.root),
                // Confine directory searches to their approved physical root.
                Scope::Listing(_) | Scope::Search(_) | Scope::FilteredSearch(_)
                    if kind.is_dir() =>
                {
                    (path.as_str(), target)
                }
                _ => return Err(UNAVAILABLE),
            }
        };
        let backend = RealBackend::rooted(root)
            .map_err(|_| {
                if mount == "/project" {
                    missing
                } else {
                    UNAVAILABLE
                }
            })?
            .with_writability(Writability::ReadOnly);
        Ok(VfsRef::builder()
            .mount(mount, backend)
            .policy(self.scope)
            .build())
    }
}

impl Policy for Scope {
    fn check(&self, op: Op, path: &VfsPath) -> Verdict {
        let path = path.as_str();
        let allowed = match self {
            Self::File(file) => matches!(op, Op::Stat | Op::Read) && path == file,
            Self::Listing(root) | Self::Search(root) | Self::FilteredSearch(root) => {
                let read = matches!(self, Self::Search(_))
                    || (matches!(self, Self::FilteredSearch(_)) && path != root);
                (matches!(op, Op::Stat | Op::List) || (read && matches!(op, Op::Read)))
                    && directory(path)
                    && (path == root
                        || path
                            .strip_prefix(root.as_str())
                            .is_some_and(|rest| rest.starts_with('/')))
            }
        };
        if allowed {
            Verdict::Allow
        } else {
            Verdict::Deny("Outside the approved project operation.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use runvil_host::vfs::Origin;

    #[test]
    fn listing_is_limited_to_names_in_one_subtree() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for path in ["src", "src/deep", "src/.git", "src-other"] {
            std::fs::create_dir(root.join(path)).unwrap();
        }
        std::fs::write(root.join("src/deep/file"), b"private").unwrap();
        let project = Project::new("Sample".into(), root.canonicalize().unwrap());
        let grant = project.grant(Scope::Listing("/project/src".into()));
        let files = grant.open().unwrap();
        let access = files.acquire(Origin::new("ListDir")).unwrap();
        assert_eq!(access.list("/project/src/deep").unwrap().len(), 1);
        assert!(access.read("/project/src/deep/file").is_err());
        for path in ["/project", "/project/src-other", "/project/src/.git"] {
            assert!(access.list(path).is_err());
        }
    }

    #[test]
    fn filtered_search_can_read_descendants_but_never_a_named_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("src")).unwrap();
        std::fs::write(root.join("src/note.txt"), b"inside").unwrap();
        std::fs::write(root.join("other.txt"), b"outside").unwrap();
        let project = Project::new("Sample".into(), root);
        let file = "/project/src/note.txt";
        let filtered = |path: &str| project.grant(Scope::FilteredSearch(path.into())).open();
        assert_eq!(filtered(file).err(), Some(FILTERS_NEED_DIRECTORY));
        assert_eq!(filtered("/project/missing").err(), Some(UNAVAILABLE));
        let direct = project.grant(Scope::Search(file.into())).open().unwrap();
        let access = direct.acquire(Origin::new("Grep")).unwrap();
        assert_eq!(access.read(file).unwrap(), b"inside");
        let files = filtered("/project/src").unwrap();
        let access = files.acquire(Origin::new("Grep")).unwrap();
        assert_eq!(access.list("/project/src").unwrap().len(), 1);
        assert_eq!(access.read(file).unwrap(), b"inside");
        assert!(access.read("/project/other.txt").is_err());
        assert!(access.write(file, b"changed").is_err());
    }

    #[test]
    fn file_grants_reject_directories_git_metadata_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("src/.GiT")).unwrap();
        std::fs::write(root.join(".git"), b"gitdir: private").unwrap();
        std::fs::write(root.join("src/.GiT/config"), b"private").unwrap();
        let project = Project::new("Sample".into(), root);
        for path in [
            "/project",
            "/project/src",
            "/project/.git",
            "/project/src/.GiT/config",
            "/project/missing",
        ] {
            let grant = project.grant(Scope::File(path.into()));
            assert_eq!(grant.open().err(), Some(UNAVAILABLE), "{path}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn file_grants_reject_aliases_even_inside_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::write(root.join("private"), b"private").unwrap();
        std::os::unix::fs::symlink("private", root.join("alias")).unwrap();
        let project = Project::new("Sample".into(), root);
        let grant = project.grant(Scope::File("/project/alias".into()));
        assert_eq!(grant.open().err(), Some(UNAVAILABLE));
    }

    #[test]
    fn only_one_canonical_project_file_can_be_read() {
        let dir = tempfile::tempdir().unwrap();
        for file in ["one", "two"] {
            std::fs::write(dir.path().join(file), file).unwrap();
        }
        let project = Project::new("Test".into(), dir.path().canonicalize().unwrap());
        for path in [
            "/project/.git",
            "/project/src/.GiT/config",
            "/project/",
            "/project/../out",
            "/project/sub//file",
            "/project/./one",
            "/project/C:/file",
            "/project/a\\b",
            "/project/one.",
        ] {
            assert!(!document(path), "{path}");
            assert!(project.grant(Scope::File(path.into())).open().is_err());
        }
        let files = project
            .grant(Scope::File("/project/one".into()))
            .open()
            .unwrap();
        let access = files.acquire(Origin::new("Read")).unwrap();
        assert_eq!(access.read("/project/one").unwrap(), b"one");
        assert!(access.read("/project/two").is_err());
        assert!(access.list("/project").is_err());
        assert!(access.write("/project/one", b"changed").is_err());
        assert_eq!(std::fs::read(dir.path().join("one")).unwrap(), b"one");
    }
}
