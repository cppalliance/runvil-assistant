//! A user message and the files the user explicitly chose to include.

use std::collections::HashSet;

use assistant_plugins::Snapshot;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use runvil_types::{BlockContent, ImageSource, Message, MessageBlock, MessageRole};

const IMAGE_LIMIT: usize = 4 * 1024 * 1024;
const INVALID_IMAGE: &str = "Choose a readable PNG or JPEG image.";
const LARGE_IMAGE: &str = "Choose images totaling 4 MB or less.";

// The webview decodes previews. Here enforce the transport size, allow
// only inline data, and check the file signature before calling Runvil.
fn image_size(url: &str, remaining: usize) -> Result<usize, &'static str> {
    let (header, data) = url.split_once(',').ok_or(INVALID_IMAGE)?;
    let signature: &[u8] = match header {
        "data:image/png;base64" => b"\x89PNG\r\n\x1a\n",
        "data:image/jpeg;base64" => b"\xff\xd8\xff",
        _ => return Err(INVALID_IMAGE),
    };
    if data.len() > remaining.div_ceil(3) * 4 {
        return Err(LARGE_IMAGE);
    }
    let bytes = STANDARD.decode(data).map_err(|_| INVALID_IMAGE)?;
    if bytes.len() > remaining {
        return Err(LARGE_IMAGE);
    }
    if !bytes.starts_with(signature) || bytes.len() == signature.len() {
        return Err(INVALID_IMAGE);
    }
    Ok(bytes.len())
}

/// Pending input. Attachments are snapshots. Constructing or sending a
/// question never opens a path on the machine.
pub struct Question {
    text: String,
    quotes: Vec<String>,
    pub(super) project: Option<crate::Project>,
    pub(super) mcp_server: Option<String>,
    files: Vec<(String, String)>,
    on_request: HashSet<String>,
    images: Vec<String>,
}

impl Question {
    /// Start with just the user's words.
    #[must_use]
    pub fn new(text: String) -> Self {
        Self {
            text,
            quotes: Vec::new(),
            project: None,
            mcp_server: None,
            files: Vec::new(),
            on_request: HashSet::new(),
            images: Vec::new(),
        }
    }

    /// Scope requests for project files to the folder selected in the desktop.
    #[must_use]
    pub fn with_project(mut self, project: crate::Project) -> Self {
        self.project = Some(project);
        self
    }

    /// Choose one configured MCP server for this turn only. Discovery
    /// starts when the turn runs. Every tool call still needs approval.
    #[must_use]
    pub fn with_mcp_server(mut self, server: String) -> Self {
        self.mcp_server = Some(server);
        self
    }

    /// Include a named text file in both the prompt and the tool workspace.
    #[must_use]
    pub fn with_file(mut self, name: String, contents: String) -> Self {
        self.files.push((name, contents));
        self
    }

    /// Provide a private copy for approved tools. Initially the model
    /// receives only its name, virtual path and size. Approving a read,
    /// search or Shell request can send parts of this file to the model.
    #[must_use]
    pub fn with_tool_file(mut self, name: String, contents: String) -> Self {
        self.on_request.insert(name.clone());
        self.with_file(name, contents)
    }

    /// Include a selected passage as context for the model only.
    #[must_use]
    pub fn with_quote(mut self, text: String) -> Self {
        self.quotes.push(text);
        self
    }

    /// Include an inline PNG or JPEG for the model only. No shell copy.
    #[must_use]
    pub fn with_image(mut self, data: String) -> Self {
        self.images.push(data);
        self
    }

    pub(crate) fn prepare(self) -> Result<(Message, Snapshot), &'static str> {
        if self.text.trim().is_empty() {
            return Err("Enter a message first.");
        }
        if self.text.len() > 64 * 1024 {
            return Err("Shorten your message to 64 KB or less.");
        }
        if self.quotes.len() > 8 || self.quotes.iter().map(String::len).sum::<usize>() > 64 * 1024 {
            return Err("Choose up to 8 passages totaling 64 KB or less.");
        }
        if self.files.len() + self.images.len() > 8 {
            return Err("Choose up to 8 files.");
        }
        let snapshot = Snapshot::new(self.files)?;
        let mut blocks = vec![MessageBlock::text(self.text)];
        for quote in self.quotes {
            if quote.trim().is_empty() {
                return Err("Select some text first.");
            }
            let quoted = quote.replace('\n', "\n> ");
            blocks.push(MessageBlock::text(format!(
                "\n\nSelected text:\n> {quoted}"
            )));
        }
        let mut remaining = 64_usize * 1024;
        for (name, contents) in snapshot.files() {
            if self.on_request.contains(name) {
                blocks.push(MessageBlock::text(format!(
                    "\n\nAttached file: {name} ({} bytes)\nAvailable this turn at /{name}. \
                     Use Read with offset and limit for specific lines. Tools require approval.",
                    contents.len()
                )));
                continue;
            }
            remaining = remaining
                .checked_sub(contents.len())
                .ok_or("Choose files totaling 64 KB or less for direct sharing.")?;
            blocks.push(MessageBlock::text(format!(
                "\n\nAttached file: {name}\nShell path for this turn: /{name}\n{contents}"
            )));
        }
        let mut remaining = IMAGE_LIMIT;
        for url in self.images {
            remaining -= image_size(&url, remaining)?;
            blocks.push(MessageBlock::new(BlockContent::Image(ImageSource { url })));
        }
        Ok((Message::new(MessageRole::User, blocks), snapshot))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_selection_is_turn_configuration_and_stays_out_of_prompt_and_files() {
        let question = Question::new("Look up this item".into());
        assert!(question.mcp_server.is_none());
        let question = question.with_mcp_server("chosen".into());
        assert_eq!(question.mcp_server.as_deref(), Some("chosen"));
        let (message, files) = question.prepare().unwrap();
        assert_eq!(message.visible_text(), "Look up this item");
        assert_eq!(files.files().count(), 0);
    }

    #[test]
    fn quote_only_the_selected_lines_without_creating_shell_files() {
        let question = || Question::new("Explain this".into());
        let (message, snapshot) = question().with_quote("one\ntwo".into()).prepare().unwrap();
        assert_eq!(
            message.visible_text(),
            "Explain this\n\nSelected text:\n> one\n> two"
        );
        assert_eq!(snapshot.files().count(), 0);
        assert!(question().with_quote("  ".into()).prepare().is_err());
        let too_many = (0..9).fold(question(), |q, _| q.with_quote("word".into()));
        assert!(too_many.prepare().is_err());
        let total = question().with_quote("é".repeat(32 * 1024));
        assert!(total.with_quote("a".into()).prepare().is_err());
    }

    #[test]
    fn only_inline_images_reach_the_model_and_never_the_shell() {
        let jpeg = "data:image/jpeg;base64,/9j/4A==";
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        let (message, shell) = Question::new("Explain".into())
            .with_image(png.into())
            .prepare()
            .unwrap();
        assert_eq!(message.visible_text(), "Explain");
        assert_eq!(shell.files().count(), 0);
        assert_eq!(image_size(jpeg, 4), Ok(4));
        assert_eq!(image_size(jpeg, 3), Err(LARGE_IMAGE));
        for invalid in [
            "https://example.com/file.png",
            "file:///private.png",
            "data:image/png;base64,/9j/4A==",
            "data:image/jpeg;base64,***",
            "data:image/svg+xml;base64,/9j/4A==",
        ] {
            assert_eq!(image_size(invalid, IMAGE_LIMIT), Err(INVALID_IMAGE));
        }
    }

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
    fn tool_files_only_expose_metadata_before_review() {
        let question = || Question::new("Compare".into());
        let (prompt, snapshot) = question()
            .with_file("small.txt".into(), "included".into())
            .with_tool_file("large.txt".into(), "private\n".repeat(81920))
            .prepare()
            .unwrap();
        let text = prompt.visible_text();
        assert!(text.contains("included"));
        assert!(text.contains("655360 bytes"));
        assert!(text.contains("/large.txt"));
        assert!(!text.contains("private"));
        assert_eq!(snapshot.files().last().unwrap().1.len(), 655_360);

        let max = || question().with_tool_file("notes".into(), "é".repeat(512 * 1024));
        assert!(max().prepare().is_ok());
        assert!(
            max()
                .with_file("more".into(), "a".into())
                .prepare()
                .is_err()
        );
        assert!(
            question()
                .with_tool_file("Text".into(), "private".into())
                .with_file("text".into(), "public".into())
                .prepare()
                .is_err()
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
                .with_image("data:image/jpeg;base64,/9j/4A==".into())
                .prepare()
                .is_err()
        );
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
