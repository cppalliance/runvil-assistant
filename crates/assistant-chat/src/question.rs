//! A user message and the files the user explicitly chose to include.

use assistant_plugins::Snapshot;
use runvil_types::{Message, MessageBlock, MessageRole};

/// Pending input. Attachments are snapshots. Constructing or sending a
/// question never opens a path on the machine.
pub struct Question {
    text: String,
    files: Vec<(String, String)>,
}

impl Question {
    /// Start with just the user's words.
    #[must_use]
    pub fn new(text: String) -> Self {
        Self {
            text,
            files: Vec::new(),
        }
    }

    /// Append a named text file to the selected attachments.
    #[must_use]
    pub fn with_file(mut self, name: String, contents: String) -> Self {
        self.files.push((name, contents));
        self
    }

    pub(crate) fn prepare(self) -> Result<(Message, Snapshot), &'static str> {
        if self.text.trim().is_empty() {
            return Err("Enter a message first.");
        }
        if self.text.len() > 64 * 1024 {
            return Err("Shorten your message to 64 KB or less.");
        }
        let snapshot = Snapshot::new(self.files)?;
        let mut blocks = vec![MessageBlock::text(self.text)];
        for (name, contents) in snapshot.files() {
            blocks.push(MessageBlock::text(format!(
                "\n\nAttached file: {name}\nShell path for this turn: /{name}\n{contents}"
            )));
        }
        Ok((Message::new(MessageRole::User, blocks), snapshot))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_send_an_explicitly_named_text_snapshot() {
        let snapshot = |name: &str, content: &str| {
            Question::new("Read this".into())
                .with_file(name.into(), content.into())
                .prepare()
        };
        for name in ["", ".", "..", "a\nb", "../secret", "C:\\secret", "C:name"] {
            assert!(snapshot(name, "test").is_err());
        }
        assert!(snapshot("source", &"é".repeat(32 * 1024 + 1)).is_err());
        assert!(snapshot("binary", "nul\0").is_err());
        let (file, source) = snapshot("hello.rs", "fn main() {}").unwrap();
        assert_eq!(source.files().next(), Some(("hello.rs", "fn main() {}")));
        assert_eq!(file.role(), MessageRole::User);
        assert_eq!(
            file.visible_text(),
            "Read this\n\nAttached file: hello.rs\nShell path for this turn: /hello.rs\nfn main() {}"
        );
    }

    #[test]
    fn limit_the_whole_selection_and_reject_name_collisions() {
        let files = |n| {
            (0..n).fold(Question::new("Compare".into()), |q, i| {
                q.with_file(format!("source-{i}"), "é".repeat(4096))
            })
        };
        assert!(files(8).prepare().is_ok());
        assert!(
            files(8)
                .with_file("extra".into(), String::new())
                .prepare()
                .is_err()
        );
        assert!(
            files(7)
                .with_file("extra".into(), "a".repeat(8193))
                .prepare()
                .is_err()
        );
        assert!(
            files(1)
                .with_file("SOURCE-0".into(), "different".into())
                .prepare()
                .is_err()
        );
    }
}
