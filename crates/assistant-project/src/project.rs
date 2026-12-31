//! One folder chosen in the desktop. The UI and approved tools each open
//! a grant scoped to the requested operation.

use std::path::{Path, PathBuf};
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
    /// Empty and whitespace-only names are rejected. Natural right-to-left
    /// text is allowed. Control characters and explicit direction overrides
    /// can hide or reorder the approval.
    #[must_use]
    pub fn supports_label(name: &str) -> bool {
        !name.trim().is_empty() && crate::is_visible(name)
    }

    /// Whether an attachment name collides with the `/project` mount point.
    #[must_use]
    pub fn conflicts_with_mount(name: &str) -> bool {
        name.eq_ignore_ascii_case("project")
    }

    /// Open a read-only search grant for `/project` layered over temporary
    /// turn files.
    ///
    /// # Errors
    /// Returns an error if the project root is unavailable or non-canonical.
    pub fn open_with_temporary(&self, temporary: VfsRef) -> Result<VfsRef, &'static str> {
        self.grant(Scope::Search).with_temporary(temporary)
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
    Search,
}

/// Whether `path` is `/project` or a valid virtual descendant under it.
/// This is a purely syntactic check and does not inspect the filesystem.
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

fn is_reparse_or_symlink(meta: &std::fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    false
}

fn is_canonical_dir(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    !is_reparse_or_symlink(&meta)
        && meta.is_dir()
        && path.canonicalize().is_ok_and(|canonical| canonical == path)
}

fn is_canonical_descendant(root: &Path, path: &str) -> bool {
    let Ok(root_meta) = std::fs::symlink_metadata(root) else {
        return false;
    };
    if is_reparse_or_symlink(&root_meta) || !root_meta.is_dir() {
        return false;
    }
    let mut existing = root.to_path_buf();
    if let Some(relative) = path.strip_prefix("/project/") {
        for part in relative.split('/') {
            existing.push(part);
            match std::fs::symlink_metadata(&existing) {
                Ok(meta) => {
                    if is_reparse_or_symlink(&meta) {
                        return false;
                    }
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                    existing.pop();
                    break;
                }
                Err(_) => return false,
            }
        }
    } else if path != "/project" {
        return false;
    }
    existing
        .canonicalize()
        .is_ok_and(|canonical| canonical == existing)
}

impl Grant {
    // Reject an alias for a different file or subtree before opening it.
    fn canonical_target(&self, path: &str) -> Result<PathBuf, &'static str> {
        let mut target = self.root.clone();
        for part in path.split('/').skip(2) {
            target.push(part);
            let meta = std::fs::symlink_metadata(&target).map_err(|_| UNAVAILABLE)?;
            if is_reparse_or_symlink(&meta) {
                return Err(UNAVAILABLE);
            }
        }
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
            Scope::File(path) if document(path) => path.as_str(),
            Scope::Listing(path) if directory(path) => path.as_str(),
            Scope::Search => "/project",
            _ => return Err(UNAVAILABLE),
        };
        if !is_canonical_dir(&self.root) {
            return Err(missing);
        }
        let project_root = self.root.clone();
        let (mount, root) = if path == "/project" {
            ("/project", self.root)
        } else {
            let target = self.canonical_target(path)?;
            let kind = target
                .symlink_metadata()
                .map_err(|_| UNAVAILABLE)?
                .file_type();
            match &self.scope {
                Scope::File(_) if kind.is_file() => ("/project", self.root),
                Scope::Listing(_) if kind.is_dir() => (path, target),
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
                root: project_root,
                project: self.scope,
                temporary: has_temporary,
            })
            .build())
    }
}

// Project access and temporary files are host resources, independent of tools.
struct ResourceScope {
    root: PathBuf,
    project: Scope,
    temporary: bool,
}

impl Policy for ResourceScope {
    fn check(&self, op: Op, path: &VfsPath) -> Verdict {
        let path = path.as_str();
        let allowed = (self.temporary && path != "/project" && !path.starts_with("/project/"))
            || (self.project.allows(op, path) && is_canonical_descendant(&self.root, path));
        if allowed {
            Verdict::Allow
        } else {
            Verdict::Deny("Outside the approved project operation.".into())
        }
    }
}

impl Scope {
    fn allows(&self, op: Op, path: &str) -> bool {
        match self {
            Self::File(file) => matches!(op, Op::Stat | Op::Read) && path == file,
            Self::Listing(root) => {
                matches!(op, Op::Stat | Op::List)
                    && directory(path)
                    && (path == root
                        || path
                            .strip_prefix(root.as_str())
                            .is_some_and(|rest| rest.starts_with('/')))
            }
            Self::Search => matches!(op, Op::Stat | Op::List | Op::Read) && directory(path),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use runvil_host::vfs::{MemoryBackend, Origin, VfsError};

    #[test]
    fn supports_label_rejects_empty_whitespace_and_invisible_controls() {
        for valid in ["workspace", "my project", "مشروع", "אבג"] {
            assert!(Project::supports_label(valid), "{valid:?}");
        }
        for invalid in ["", " ", "   \t\r\n", "a\0b", "a\nb", "a\u{202e}b"] {
            assert!(!Project::supports_label(invalid), "{invalid:?}");
        }
    }

    #[test]
    fn conflicts_with_mount_matches_project_case_insensitively() {
        for colliding in ["project", "Project", "PROJECT"] {
            assert!(Project::conflicts_with_mount(colliding), "{colliding}");
        }
        for allowed in ["", "projects", "my-project", "project.txt"] {
            assert!(!Project::conflicts_with_mount(allowed), "{allowed}");
        }
    }

    #[test]
    fn open_with_temporary_isolates_temporary_writes_from_readonly_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/config"), b"secret").unwrap();
        std::fs::write(root.join("one"), b"project").unwrap();
        let project = Project::new(root.clone());
        let temporary = VfsRef::new(MemoryBackend::new());
        let files = project.open_with_temporary(temporary).unwrap();
        let access = files.acquire(Origin::new("Read")).unwrap();

        access.write("/note.txt", b"draft").unwrap();
        assert_eq!(access.read("/note.txt").unwrap(), b"draft");
        assert_eq!(access.read("/project/one").unwrap(), b"project");
        assert!(
            access
                .list("/project")
                .unwrap()
                .iter()
                .any(|entry| entry.name == "one")
        );
        assert!(access.write("/project/one", b"changed").is_err());
        assert_eq!(std::fs::read(root.join("one")).unwrap(), b"project");
        assert!(access.read("/project/.git").is_err());
        assert!(access.list("/project/.git").is_err());
        assert!(access.read("/project/.git/config").is_err());
    }

    #[cfg(any(unix, windows))]
    fn assert_alias_denied(access: &runvil_host::vfs::Access, path: &str) {
        assert!(
            matches!(access.stat(path), Err(VfsError::PermissionDenied { .. })),
            "stat should deny {path}"
        );
        assert!(
            matches!(access.list(path), Err(VfsError::PermissionDenied { .. })),
            "list should deny {path}"
        );
        assert!(
            matches!(access.read(path), Err(VfsError::PermissionDenied { .. })),
            "read should deny {path}"
        );
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn open_with_temporary_and_listing_deny_in_root_aliases_and_preserve_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/config"), b"git-secret").unwrap();
        std::fs::create_dir(root.join("sibling")).unwrap();
        std::fs::write(root.join("sibling/secret.txt"), b"sibling-secret").unwrap();
        std::fs::write(root.join("direct.txt"), b"direct-secret").unwrap();

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join(".git"), root.join("git_alias")).unwrap();
            std::os::unix::fs::symlink(root.join("sibling"), root.join("dir_alias")).unwrap();
            std::os::unix::fs::symlink(root.join("direct.txt"), root.join("file_alias")).unwrap();
        }
        #[cfg(windows)]
        {
            for (alias, target) in [("git_alias", ".git"), ("dir_alias", "sibling")] {
                let status = std::process::Command::new("cmd.exe")
                    .current_dir(dir.path())
                    .args(["/d", "/c", "mklink", "/J", alias, target])
                    .output()
                    .unwrap()
                    .status;
                assert!(status.success(), "mklink /J {alias} -> {target}");
            }
        }

        let alias_paths = [
            "/project/git_alias",
            "/project/git_alias/config",
            "/project/git_alias/missing",
            "/project/dir_alias",
            "/project/dir_alias/secret.txt",
            "/project/dir_alias/missing",
            #[cfg(unix)]
            "/project/file_alias",
        ];

        let project = Project::new(root);
        let search = project
            .open_with_temporary(VfsRef::new(MemoryBackend::new()))
            .unwrap();
        let search_access = search.acquire(Origin::new("Search")).unwrap();
        assert!(search_access.stat("/project").is_ok());
        assert!(search_access.list("/project").is_ok());
        assert_eq!(
            search_access.read("/project/sibling/secret.txt").unwrap(),
            b"sibling-secret"
        );
        assert_eq!(
            search_access.read("/project/direct.txt").unwrap(),
            b"direct-secret"
        );
        for path in alias_paths {
            assert_alias_denied(&search_access, path);
        }
        for result in [
            search_access.read("/project/missing").map(|_| ()),
            search_access.stat("/project/missing").map(|_| ()),
            search_access.read("/project/sibling/missing").map(|_| ()),
        ] {
            assert!(matches!(result, Err(VfsError::NotFound { .. })));
        }

        let listing = project.open_listing("/project").unwrap();
        let list_access = listing.acquire(Origin::new("ListDir")).unwrap();
        assert!(list_access.stat("/project").is_ok());
        assert!(list_access.list("/project").is_ok());
        assert!(list_access.list("/project/sibling").is_ok());
        for path in alias_paths {
            assert_alias_denied(&list_access, path);
        }
        assert!(matches!(
            list_access.stat("/project/missing"),
            Err(VfsError::NotFound { .. })
        ));
        assert!(matches!(
            list_access.list("/project/missing"),
            Err(VfsError::NotFound { .. })
        ));
    }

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
