//! A user message and the file the user explicitly chose to include.

use assistant_plugins::Snapshot;
use runvil_types::{Message, MessageBlock, MessageRole};

/// Pending input. Attachments are snapshots. Constructing or sending a
/// question never opens a path on the machine.
pub struct Question {
    text: String,
    file: Option<(String, String)>,
}

impl Question {
    /// Start with just the user's words.
    #[must_use]
    pub fn new(text: String) -> Self {
        Self { text, file: None }
    }

    /// Include a named text file. A new selection replaces the previous one.
    #[must_use]
    pub fn with_file(mut self, name: String, contents: String) -> Self {
        self.file = Some((name, contents));
        self
    }

    pub(crate) fn prepare(self) -> Result<(Message, Option<Snapshot>), &'static str> {
        if self.text.trim().is_empty() {
            return Err("Enter a message first.");
        }
        if self.text.len() > 64 * 1024 {
            return Err("Shorten your message to 64 KB or less.");
        }
        let Some((name, contents)) = self.file else {
            return Ok((Message::user(self.text), None));
        };
        let file = Snapshot::new(name, contents)?;
        let name = file.name();
        let message = Message::new(
            MessageRole::User,
            vec![
                MessageBlock::text(self.text),
                MessageBlock::text(format!(
                    "\n\nAttached file: {name}\nShell path for this turn: /{name}\n{}",
                    file.contents()
                )),
            ],
        );
        Ok((message, Some(file)))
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
        assert_eq!(source.unwrap().name(), "hello.rs");
        assert_eq!(file.role(), MessageRole::User);
        assert_eq!(
            file.visible_text(),
            "Read this\n\nAttached file: hello.rs\nShell path for this turn: /hello.rs\nfn main() {}"
        );
    }
}
