//! A local preview reads one user-selected file without involving a model.

use runvil_host::vfs::{FileType, Origin};

use crate::project::{self, Project, Scope};

const TEXT_LIMIT: usize = 1024 * 1024;
const IMAGE_LIMIT: usize = 4 * 1024 * 1024;
const UNAVAILABLE: &str = "Unable to preview this file.";
const TEXT_TOO_LARGE: &str = "Only text files up to 1 MiB can be previewed.";
const IMAGE_TOO_LARGE: &str = "Only images up to 4 MiB can be previewed.";
const UNSUPPORTED: &str = "Only UTF-8 text, PNG, and JPEG files can be previewed.";

/// Bounded contents of one file selected in the local project browser.
/// No content is sent to a model. Image decoding belongs to the viewer.
#[derive(Debug, PartialEq, Eq)]
pub enum Preview {
    /// Original UTF-8 text, including tabs and line endings, up to 1 MiB.
    Text(String),
    /// Original image bytes, up to 4 MiB, identified by their signature.
    /// A matching signature does not guarantee the image can be decoded.
    Image {
        /// Either `image/png` or `image/jpeg`, independent of the filename.
        mime: &'static str,
        /// Unmodified file content, ready for the caller's image transport.
        bytes: Vec<u8>,
    },
}

/// Identify PNG or JPEG image content from its leading header bytes.
#[must_use]
pub fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else {
        None
    }
}

fn contents(bytes: Vec<u8>) -> Result<Preview, &'static str> {
    if let Some(mime) = image_mime(&bytes) {
        return Ok(Preview::Image { mime, bytes });
    }
    // Recheck the actual content: the file can change between header and read.
    if bytes.len() > TEXT_LIMIT {
        return Err(TEXT_TOO_LARGE);
    }
    let text = String::from_utf8(bytes).map_err(|_| UNSUPPORTED)?;
    if text
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\t' | '\n' | '\r'))
    {
        return Err(UNSUPPORTED);
    }
    Ok(Preview::Text(text))
}

impl Project {
    /// Read one file selected in the project browser as text or PNG/JPEG bytes.
    /// The virtual path must be under `/project/`. This grants no access to tools.
    /// Tabs and line endings are preserved; other control characters count as
    /// binary. Image MIME types come from the contents, not the filename.
    /// SVG and other readable source formats remain text.
    ///
    /// # Errors
    /// Returns a displayable error for an unsafe or unavailable path, a timeout,
    /// unsupported binary data, text larger than 1 MiB, or an image larger than
    /// 4 MiB. Reads are bounded and never return an over-limit partial preview.
    /// This operation changes no files; retrying a failed read is safe.
    pub async fn preview(&self, path: &str) -> Result<Preview, &'static str> {
        if !project::document(path) {
            return Err(UNAVAILABLE);
        }
        let path = path.to_owned();
        let grant = self.grant(Scope::File(path.clone()));
        project::local(move || {
            let files = grant.open()?;
            let access = files
                .acquire(Origin::new("preview"))
                .map_err(|_| UNAVAILABLE)?;
            let stat = access.stat(&path).map_err(|_| UNAVAILABLE)?;
            if stat.file_type != FileType::File {
                return Err(UNAVAILABLE);
            }
            let header = access.read_range(&path, 0, 8).map_err(|_| UNAVAILABLE)?;
            let (limit, too_large) = if image_mime(&header).is_some() {
                (IMAGE_LIMIT, IMAGE_TOO_LARGE)
            } else {
                (TEXT_LIMIT, TEXT_TOO_LARGE)
            };
            if stat.size > limit as u64 {
                return Err(too_large);
            }
            // A file can grow after stat. Read one extra byte to reject a
            // partial preview, using the selected content type's ceiling.
            let bytes = access
                .read_range(&path, 0, limit as u64 + 1)
                .map_err(|_| UNAVAILABLE)?;
            if bytes.len() > limit {
                return Err(too_large);
            }
            contents(bytes)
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
        let project = Project::new(root);
        for text in [
            "",
            "# Café\r\n\t1 | left intact\r\n",
            &"é".repeat(TEXT_LIMIT / 2),
        ] {
            fs::write(&file, text).unwrap();
            assert_eq!(
                project.preview(path).await.unwrap(),
                Preview::Text(text.into())
            );
        }
        fs::write(&file, "a".repeat(TEXT_LIMIT + 1)).unwrap();
        assert_eq!(project.preview(path).await, Err(TEXT_TOO_LARGE));
        for bytes in [b"a\0b", b"a\xffb", b"a\x01b"] {
            fs::write(&file, bytes).unwrap();
            assert_eq!(project.preview(path).await, Err(UNSUPPORTED));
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
        let project = Project::new(root);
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
            assert!(project.preview(path).await.is_err(), "{path}");
        }
        drop(dir);
        assert!(project.preview("/project/note").await.is_err());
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
        let project = Project::new(root);
        assert!(project.preview("/project/alias/note").await.is_err());
        let other = Project::new(alias);
        assert!(other.preview("/project/note").await.is_err());
    }
    #[tokio::test]
    async fn preview_uses_image_signatures_and_preserves_original_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let file = root.join("misleading.txt");
        let project = Project::new(root);
        let png: &[u8] = &[
            137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
            8, 4, 0, 0, 0, 181, 28, 12, 2, 0, 0, 0, 11, 73, 68, 65, 84, 120, 218, 99, 100, 248, 15,
            0, 1, 5, 1, 1, 39, 24, 227, 102, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
        ];
        // The image decoder, not this read adapter, decides whether a
        // signature-bearing file is intact. This JPEG is deliberately truncated.
        let jpeg: &[u8] = b"\xff\xd8\xff\xe0";
        for (mime, bytes) in [("image/png", png), ("image/jpeg", jpeg)] {
            fs::write(&file, bytes).unwrap();
            assert_eq!(
                project.preview("/project/misleading.txt").await.unwrap(),
                Preview::Image {
                    mime,
                    bytes: bytes.to_vec()
                }
            );
        }
        let source = "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>source only</script></svg>";
        fs::write(&file, source).unwrap();
        assert_eq!(
            project.preview("/project/misleading.txt").await.unwrap(),
            Preview::Text(source.into())
        );
        for unsupported in [b"GIF89a\0".as_slice(), b"\x89PNG\r\n", b"\xff\xd8"] {
            fs::write(&file, unsupported).unwrap();
            assert_eq!(
                project.preview("/project/misleading.txt").await,
                Err(UNSUPPORTED)
            );
        }
    }

    #[tokio::test]
    async fn images_use_their_own_byte_limit_and_are_never_returned_truncated() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let file = root.join("picture.png");
        let project = Project::new(root);
        for length in [TEXT_LIMIT + 1, IMAGE_LIMIT] {
            let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
            bytes.resize(length, 0);
            fs::write(&file, &bytes).unwrap();
            assert_eq!(
                project.preview("/project/picture.png").await.unwrap(),
                Preview::Image {
                    mime: "image/png",
                    bytes
                }
            );
        }
        fs::OpenOptions::new()
            .write(true)
            .open(&file)
            .unwrap()
            .set_len(IMAGE_LIMIT as u64 + 1)
            .unwrap();
        assert_eq!(
            project.preview("/project/picture.png").await,
            Err(IMAGE_TOO_LARGE)
        );
        // A filename alone never opts text into the larger image budget.
        fs::write(&file, vec![b'a'; TEXT_LIMIT + 1]).unwrap();
        assert_eq!(
            project.preview("/project/picture.png").await,
            Err(TEXT_TOO_LARGE)
        );
    }

    #[tokio::test]
    async fn preview_rejects_invalid_paths_before_acquiring_local_workers() {
        use std::sync::{Arc, Condvar, Mutex};
        use std::time::Duration;

        struct Release(Arc<(Mutex<bool>, Condvar)>);
        impl Drop for Release {
            fn drop(&mut self) {
                let (lock, condvar) = &*self.0;
                *lock.lock().unwrap() = true;
                condvar.notify_all();
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let project = Project::new(dir.path().canonicalize().unwrap());
        let gate = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Release(Arc::clone(&gate));
        let mut entered = Vec::new();
        let mut workers = Vec::new();
        for _ in 0..2 {
            let (tx, rx) = tokio::sync::oneshot::channel();
            entered.push(rx);
            let gate = Arc::clone(&gate);
            workers.push(tokio::spawn(project::local(move || {
                let _ = tx.send(());
                let (lock, condvar) = &*gate;
                let mut done = lock.lock().unwrap();
                while !*done {
                    done = condvar.wait(done).unwrap();
                }
                Ok(())
            })));
        }
        for rx in entered {
            rx.await.unwrap();
        }
        let result = tokio::time::timeout(
            Duration::from_millis(500),
            project.preview("/project/.git/config"),
        )
        .await
        .expect("invalid preview path should fail before waiting on local workers");
        assert_eq!(result, Err(UNAVAILABLE));
        drop(release);
        for worker in workers {
            assert_eq!(worker.await.unwrap(), Ok(()));
        }
    }
}
