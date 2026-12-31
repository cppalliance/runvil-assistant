//! Bounded, detached text file snapshots attached to a single turn.

use std::collections::HashSet;

use assistant_project::is_visible;

pub(crate) const MAX_FILES: usize = 8;
pub(crate) const TOO_MANY_FILES: &str = "Choose up to 8 files.";

/// A turn's initial files, in selection order. The contents have no link
/// to the originals on disk.
#[derive(Default)]
pub struct Snapshot {
    files: Vec<(String, String)>,
}

impl Snapshot {
    /// Accept a group of named UTF-8 files as a single operation.
    ///
    /// # Errors
    /// Rejects invalid or ambiguous names, binary data and selections
    /// larger than eight files or 1 MiB combined.
    pub fn new(files: Vec<(String, String)>) -> Result<Self, &'static str> {
        if files.len() > MAX_FILES {
            return Err(TOO_MANY_FILES);
        }
        let mut names = HashSet::new();
        let mut remaining: usize = 1024 * 1024;
        for (name, contents) in &files {
            if name.trim().is_empty()
                || matches!(name.as_str(), "." | "..")
                || name.len() > 1024
                || name.contains(['/', '\\', ':'])
                || !is_visible(name)
            {
                return Err("Choose a file with a valid name.");
            }
            if !names.insert(name.to_lowercase()) {
                return Err("Choose files with different names.");
            }
            if contents.contains('\0') {
                return Err("Choose readable UTF-8 text files.");
            }
            remaining = remaining
                .checked_sub(contents.len())
                .ok_or("Choose text files totaling 1 MB or less.")?;
        }
        Ok(Self { files })
    }

    /// Iterate over the original names and text, before any plugin edits.
    pub fn files(&self) -> impl Iterator<Item = (&str, &str)> {
        self.files
            .iter()
            .map(|(name, contents)| (name.as_str(), contents.as_str()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_snapshot_rejects_ambiguous_names_and_combined_oversize() {
        for name in ["", " ", ".", "..", "a/b", "a\\b", "a:b", "hidden\u{202e}"] {
            assert!(Snapshot::new(vec![(name.into(), "text".into())]).is_err());
        }
        assert!(
            Snapshot::new(vec![
                ("Note".into(), "one".into()),
                ("note".into(), "two".into())
            ])
            .is_err()
        );
        assert!(
            Snapshot::new(vec![
                ("a".into(), "x".repeat(600_000)),
                ("b".into(), "x".repeat(600_000))
            ])
            .is_err()
        );
        assert!(Snapshot::new(vec![("readable".into(), "nul\0".into())]).is_err());
    }
}
