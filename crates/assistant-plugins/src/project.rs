//! One folder chosen in the desktop. No disk I/O occurs until approval.

use std::path::PathBuf;

use runvil_vfs::{Op, Policy, RealBackend, Verdict, VfsPath, VfsRef, Writability};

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

    pub(super) fn review_label(&self) -> Option<String> {
        Self::supports_label(&self.name).then(|| self.name.clone())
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

pub(super) fn directory(path: &str) -> bool {
    (path == "/project" || valid(path))
        && !path
            .split('/')
            .any(|part| part.eq_ignore_ascii_case(".git"))
}

pub(super) fn valid(path: &str) -> bool {
    if path.len() > 4096 || !crate::operation::visible(path) {
        return false;
    }
    path.strip_prefix("/project/").is_some_and(|relative| {
        relative.split('/').all(|part| {
            !matches!(part, "" | "." | "..")
                && !part.contains(['\\', ':'])
                && !part.ends_with([' ', '.'])
        })
    })
}

impl Grant {
    pub(super) fn open(self) -> Result<VfsRef, &'static str> {
        let missing = "The project folder is unavailable. Reopen it and try again.";
        let unavailable =
            "The requested project path is unavailable. Check the path and try again.";
        let allowed = match &self.scope {
            Scope::File(path) => valid(path),
            Scope::Listing(path) | Scope::Search(path) => directory(path),
        };
        if !allowed {
            return Err(unavailable);
        }
        if !self.root.is_dir() || !self.root.canonicalize().is_ok_and(|path| path == self.root) {
            return Err(missing);
        }
        // Reject an alias for a different subtree. Also confine directory
        // searches to their approved physical root in Runvil's backend.
        let (mount, root) = match &self.scope {
            Scope::File(_) => ("/project", self.root),
            Scope::Search(path) | Scope::Listing(path) => {
                let mut target = self.root.clone();
                target.extend(path.split('/').skip(2));
                if target.canonicalize().map_err(|_| unavailable)? != target {
                    return Err(unavailable);
                }
                if target.is_dir() {
                    (path.as_str(), target)
                } else if matches!(self.scope, Scope::Search(_)) && target.is_file() {
                    ("/project", self.root)
                } else {
                    return Err(unavailable);
                }
            }
        };
        let backend = RealBackend::rooted(root)
            .map_err(|_| {
                if mount == "/project" {
                    missing
                } else {
                    unavailable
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
            Self::Listing(root) | Self::Search(root) => {
                (matches!(op, Op::Stat | Op::List)
                    || matches!((self, op), (Self::Search(_), Op::Read)))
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
    use runvil_vfs::Origin;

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
    fn only_one_canonical_project_file_can_be_read() {
        let dir = tempfile::tempdir().unwrap();
        for file in ["one", "two"] {
            std::fs::write(dir.path().join(file), file).unwrap();
        }
        let project = Project::new("Test".into(), dir.path().canonicalize().unwrap());
        for path in [
            "/project/",
            "/project/../out",
            "/project/sub//file",
            "/project/./one",
            "/project/C:/file",
            "/project/a\\b",
            "/project/one.",
        ] {
            assert!(project.grant(Scope::File(path.into())).open().is_err());
        }
        let files = project
            .grant(Scope::File("/project/one".into()))
            .open()
            .unwrap();
        let access = files.acquire(Origin::new("Read")).unwrap();
        assert_eq!(access.read("/project/one").unwrap(), b"one");
        assert!(access.read("/project/two").is_err());
        assert!(access.write("/project/one", b"changed").is_err());
        assert_eq!(std::fs::read(dir.path().join("one")).unwrap(), b"one");
    }
}
