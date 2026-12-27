//! A user message and the file the user explicitly chose to include.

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

    pub(crate) fn message(self) -> Result<Message, &'static str> {
        if self.text.trim().is_empty() {
            return Err("Enter a message first.");
        }
        if self.text.len() > 64 * 1024 {
            return Err("Shorten your message to 64 KB or less.");
        }
        let Some((name, contents)) = self.file else {
            return Ok(Message::user(self.text));
        };
        if name.trim().is_empty()
            || name.len() > 1024
            || name.contains(['/', '\\'])
            || name.chars().any(char::is_control)
        {
            return Err("Choose a file with a valid name.");
        }
        if contents.contains('\0') || contents.len() > 64 * 1024 {
            return Err("Choose a UTF-8 text file of 64 KB or less.");
        }
        Ok(Message::new(
            MessageRole::User,
            vec![
                MessageBlock::text(self.text),
                MessageBlock::text(format!("\n\nAttached file: {name}\n{contents}")),
            ],
        ))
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
                .message()
        };
        for name in ["", "a\nb", "../secret", "C:\\secret"] {
            assert!(snapshot(name, "test").is_err());
        }
        assert!(snapshot("source", &"é".repeat(32 * 1024 + 1)).is_err());
        assert!(snapshot("binary", "nul\0").is_err());
        let file = snapshot("hello.rs", "fn main() {}").unwrap();
        assert_eq!(file.role(), MessageRole::User);
        assert_eq!(
            file.visible_text(),
            "Read this\n\nAttached file: hello.rs\nfn main() {}"
        );
    }
}
