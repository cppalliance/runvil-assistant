//! A local preview reads one user-selected file without involving a model.

use runvil_vfs::{FileType, Origin};

use crate::project::{self, Project, Scope};

const LIMIT: usize = 1024 * 1024;
const UNAVAILABLE: &str = "Unable to preview this file.";
const TOO_LARGE: &str = "Only files up to 1 MiB can be previewed.";
const NOT_TEXT: &str = "Only UTF-8 text files can be previewed.";

impl Project {
    /// Read one file selected in the project browser, preserving its original text.
    /// The virtual path must be under `/project/`. This grants no access to tools.
    /// Tabs and line endings are preserved. Other control characters count as binary.
    ///
    /// # Errors
    /// Returns a displayable error for an unsafe or unavailable path, a timeout,
    /// a binary or non-UTF-8 file, or a file larger than 1 MiB.
    pub async fn preview_text(&self, path: &str) -> Result<String, &'static str> {
        let path = path.to_owned();
        let grant = self.grant(Scope::File(path.clone()));
        project::local(move || {
            let files = grant.open_document()?;
            let access = files
                .acquire(Origin::new("preview"))
                .map_err(|_| UNAVAILABLE)?;
            let stat = access.stat(&path).map_err(|_| UNAVAILABLE)?;
            if stat.file_type != FileType::File {
                return Err(UNAVAILABLE);
            }
            if stat.size > LIMIT as u64 {
                return Err(TOO_LARGE);
            }
            // A file can grow after stat. Bound the read and reject a partial preview.
            let bytes = access
                .read_range(&path, 0, LIMIT as u64 + 1)
                .map_err(|_| UNAVAILABLE)?;
            if bytes.len() > LIMIT {
                return Err(TOO_LARGE);
            }
            let text = String::from_utf8(bytes).map_err(|_| NOT_TEXT)?;
            if text
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\t' | '\n' | '\r'))
            {
                return Err(NOT_TEXT);
            }
            Ok(text)
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[tokio::test]
    async fn preview_preserves_original_text_and_checks_the_byte_limit() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("notes")).unwrap();
        let file = root.join("notes").join("one file.md");
        let path = "/project/notes/one file.md";
        let project = Project::new("Example".into(), root);
        for text in [
            "",
            "# Café\r\n\t1 | left intact\r\n",
            &"é".repeat(LIMIT / 2),
        ] {
            fs::write(&file, text).unwrap();
            assert_eq!(project.preview_text(path).await.unwrap(), text);
        }
        fs::write(&file, "a".repeat(LIMIT + 1)).unwrap();
        assert_eq!(project.preview_text(path).await, Err(TOO_LARGE));
        for bytes in [b"a\0b", b"a\xffb", b"a\x01b"] {
            fs::write(&file, bytes).unwrap();
            assert_eq!(project.preview_text(path).await, Err(NOT_TEXT));
        }
    }

    #[tokio::test]
    async fn preview_rejects_noncanonical_paths_directories_and_git_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join(".GiT")).unwrap();
        fs::create_dir(root.join("folder")).unwrap();
        fs::write(root.join(".GiT").join("config"), "private").unwrap();
        fs::write(root.join("note"), "text").unwrap();
        let project = Project::new("Example".into(), root);
        for path in [
            "/project",
            "/project/folder",
            "/project/.GiT/config",
            "/project/.GiT/../note",
            "/note",
            "/project/./note",
            "/project//note",
            "/project/note.",
            "/project/note:stream",
            "/project/missing",
        ] {
            assert!(project.preview_text(path).await.is_err(), "{path}");
        }
        drop(dir);
        assert!(project.preview_text("/project/note").await.is_err());
    }

    #[cfg(any(unix, windows))]
    #[tokio::test]
    async fn preview_rejects_aliases_even_if_their_targets_are_inside_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let folder = root.join("folder");
        let alias = root.join("alias");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("note"), "private").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&folder, &alias).unwrap();
        // A directory junction needs no Windows symlink privilege.
        #[cfg(windows)]
        assert!(
            std::process::Command::new("cmd.exe")
                .current_dir(dir.path())
                .args(["/d", "/c", "mklink", "/J", "alias", "folder"])
                .output()
                .unwrap()
                .status
                .success()
        );
        assert_eq!(alias.canonicalize().unwrap(), folder);
        let project = Project::new("Example".into(), root);
        assert!(project.preview_text("/project/alias/note").await.is_err());
        let other = Project::new("Alias".into(), alias);
        assert!(other.preview_text("/project/note").await.is_err());
    }
}
