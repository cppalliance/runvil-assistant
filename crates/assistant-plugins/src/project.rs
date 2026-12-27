//! One folder chosen in the desktop. No disk I/O occurs until approval.

use std::path::PathBuf;

use runvil_vfs::{Op, Policy, RealBackend, Verdict, VfsPath, VfsRef, Writability};

/// The project's user-visible label and its canonical local directory.
/// Only the label can appear in the approval. Neither goes to the model.
pub struct Project {
    pub(super) name: String,
    root: PathBuf,
}

impl Project {
    /// Associate the registered folder with a chat. The host must supply
    /// the canonical directory returned when the user picked it.
    #[must_use]
    pub fn new(name: String, root: PathBuf) -> Self {
        Self { name, root }
    }

    pub(super) fn read(&self, path: String) -> ProjectRead {
        ProjectRead {
            root: self.root.clone(),
            path,
        }
    }
}

pub(super) struct ProjectRead {
    root: PathBuf,
    path: String,
}

pub(super) fn valid(path: &str) -> bool {
    path.strip_prefix("/project/").is_some_and(|relative| {
        relative.split('/').all(|part| {
            !matches!(part, "" | "." | "..")
                && !part.contains(['\\', ':'])
                && !part.ends_with([' ', '.'])
                && !part
                    .chars()
                    .any(|c| matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        })
    })
}

impl ProjectRead {
    pub(super) fn open(self) -> Result<VfsRef, &'static str> {
        let missing = "The project folder is unavailable. Reopen it and try again.";
        if !valid(&self.path) || !self.root.canonicalize().is_ok_and(|path| path == self.root) {
            return Err(missing);
        }
        let backend = RealBackend::rooted(self.root)
            .map_err(|_| missing)?
            .with_writability(Writability::ReadOnly);
        Ok(VfsRef::builder()
            .mount("/project", backend)
            .policy(OnlyFile(self.path))
            .build())
    }
}

struct OnlyFile(String);

impl Policy for OnlyFile {
    fn check(&self, op: Op, path: &VfsPath) -> Verdict {
        if matches!(op, Op::Stat | Op::Read) && path.as_str() == self.0 {
            Verdict::Allow
        } else {
            Verdict::Deny("Only the approved file can be read.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use runvil_vfs::Origin;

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
            assert!(project.read(path.into()).open().is_err());
        }
        let files = project.read("/project/one".into()).open().unwrap();
        let access = files.acquire(Origin::new("Read")).unwrap();
        assert_eq!(access.read("/project/one").unwrap(), b"one");
        assert!(access.read("/project/two").is_err());
        assert!(access.write("/project/one", b"changed").is_err());
        assert_eq!(std::fs::read(dir.path().join("one")).unwrap(), b"one");
    }
}
