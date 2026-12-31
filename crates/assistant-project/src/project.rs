//! One folder chosen in the desktop. The UI and approved tools each open
//! a grant scoped to the requested operation.

use std::path::PathBuf;
use std::time::Duration;

use runvil_host::vfs::{Op, Policy, RealBackend, Verdict, VfsPath, VfsRef, Writability};
use tokio::sync::Semaphore;

const UNAVAILABLE: &str =
    "The requested project path is unavailable. Check the path and try again.";

/// Run synchronous local work on a bounded blocking worker pool with a
/// four-second deadline. Timed-out or canceled callers keep their permit
/// held until the underlying worker exits.
///
/// # Errors
/// Returns a short error if the worker pool closes, fails, or times out.
pub async fn local<T: Send + 'static>(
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

/// The project's canonical local directory.
/// Its physical path stays private; tools use the virtual `/project` mount.
#[derive(Clone)]
pub struct Project {
    root: PathBuf,
}

impl Project {
    /// Associate the registered folder with a chat. The host must supply
    /// the canonical directory returned when the user picked it.
    #[must_use]
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    /// Whether a folder name can identify the project in a tool approval.
    /// Natural right-to-left text is allowed. Control characters and
    /// explicit direction overrides can hide or reorder the approval.
    #[must_use]
    pub fn supports_label(name: &str) -> bool {
        !name.trim().is_empty() && crate::is_visible(name)
    }

    /// Open a read-only search grant for `/project` layered over temporary
    /// turn files.
    ///
    /// # Errors
    /// Returns an error if the project root is unavailable or non-canonical.
    pub fn open_with_temporary(&self, temporary: VfsRef) -> Result<VfsRef, &'static str> {
        self.grant(Scope::Search("/project".into()))
            .with_temporary(temporary)
    }

    /// Open a read-only directory listing grant confined to `path`.
    ///
    /// # Errors
    /// Returns an error if `path` is invalid or the folder is unavailable.
    pub fn open_listing(&self, path: &str) -> Result<VfsRef, &'static str> {
        self.grant(Scope::Listing(path.to_owned())).open()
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
}

/// Whether `path` is `/project` or a valid virtual descendant under it.
#[must_use]
pub fn directory(path: &str) -> bool {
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
        self.open_with(None)
    }

    pub(super) fn with_temporary(self, temporary: VfsRef) -> Result<VfsRef, &'static str> {
        self.open_with(Some(temporary))
    }

    fn open_with(self, temporary: Option<VfsRef>) -> Result<VfsRef, &'static str> {
        let missing = "The project folder is unavailable. Reopen it and try again.";
        let path = match &self.scope {
            Scope::File(path) if document(path) => path,
            Scope::Listing(path) | Scope::Search(path) if directory(path) => path,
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
                Scope::File(_) | Scope::Search(_) if kind.is_file() => ("/project", self.root),
                // Confine directory searches to their approved physical root.
                Scope::Listing(_) | Scope::Search(_) if kind.is_dir() => (path.as_str(), target),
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
        let has_temporary = temporary.is_some();
        let mut builder = VfsRef::builder();
        if let Some(temporary) = temporary {
            builder = builder.mount("/", temporary);
        }
        let builder = builder.mount(mount, backend);
        Ok(builder
            .policy(ResourceScope {
                project: self.scope,
                temporary: has_temporary,
            })
            .build())
    }
}

// Project access and temporary files are host resources, independent of tools.
struct ResourceScope {
    project: Scope,
    temporary: bool,
}
impl Policy for ResourceScope {
    fn check(&self, op: Op, path: &VfsPath) -> Verdict {
        if self.temporary && path.as_str() != "/project" && !path.as_str().starts_with("/project/")
        {
            Verdict::Allow
        } else {
            self.project.check(op, path)
        }
    }
}

impl Policy for Scope {
    fn check(&self, op: Op, path: &VfsPath) -> Verdict {
        let path = path.as_str();
        let allowed = match self {
            Self::File(file) => matches!(op, Op::Stat | Op::Read) && path == file,
            Self::Listing(root) | Self::Search(root) => {
                let read = matches!(self, Self::Search(_));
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
        let project = Project::new(root.canonicalize().unwrap());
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
    fn file_grants_reject_directories_git_metadata_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("src/.GiT")).unwrap();
        std::fs::write(root.join(".git"), b"gitdir: private").unwrap();
        std::fs::write(root.join("src/.GiT/config"), b"private").unwrap();
        let project = Project::new(root);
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
        let project = Project::new(root);
        let grant = project.grant(Scope::File("/project/alias".into()));
        assert_eq!(grant.open().err(), Some(UNAVAILABLE));
    }

    #[test]
    fn only_one_canonical_project_file_can_be_read() {
        let dir = tempfile::tempdir().unwrap();
        for file in ["one", "two"] {
            std::fs::write(dir.path().join(file), file).unwrap();
        }
        let project = Project::new(dir.path().canonicalize().unwrap());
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
