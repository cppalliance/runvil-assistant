//! A user message and the files the user explicitly chose to include.

use std::sync::LazyLock;

use assistant_project::{Project, image_mime};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use runvil_context::SharedItem;
use runvil_types::{BlockContent, ImageSource, MessageBlock, MessageRole};

use crate::Snapshot;
use crate::snapshot::{MAX_FILES, TOO_MANY_FILES};

const IMAGE_LIMIT: usize = 4 * 1024 * 1024;
const INVALID_IMAGE: &str = "Choose a readable PNG or JPEG image.";
const LARGE_IMAGE: &str = "Choose images totaling 4 MB or less.";
static INVALID_TOOL_LIMIT: LazyLock<String> = LazyLock::new(|| {
    format!(
        "Choose a tool-call limit from 1 to {}.",
        Question::MAX_TOOL_CALLS
    )
});

// The webview decodes previews. Here enforce the transport size, allow
// only inline data, and check the file signature before calling Runvil.
fn image_size(url: &str, remaining: usize) -> Result<usize, &'static str> {
    let (header, data) = url.split_once(',').ok_or(INVALID_IMAGE)?;
    let (expected_mime, signature_len) = match header {
        "data:image/png;base64" => ("image/png", 8),
        "data:image/jpeg;base64" => ("image/jpeg", 3),
        _ => return Err(INVALID_IMAGE),
    };
    if data.len() > remaining.div_ceil(3) * 4 {
        return Err(LARGE_IMAGE);
    }
    let bytes = STANDARD.decode(data).map_err(|_| INVALID_IMAGE)?;
    if bytes.len() > remaining {
        return Err(LARGE_IMAGE);
    }
    if image_mime(&bytes) != Some(expected_mime) || bytes.len() == signature_len {
        return Err(INVALID_IMAGE);
    }
    Ok(bytes.len())
}

/// Pending input. Attachments are snapshots. Their names are never opened
/// as host paths. See [`Self::with_mcp_server`] for discovery on send.
pub struct Question {
    text: String,
    quotes: Vec<String>,
    project: Option<Project>,
    instructions: Option<(String, String)>,
    chat_instructions: Option<String>,
    mcp_server: Option<String>,
    plugins: Option<Vec<String>>,
    files: Vec<(String, String)>,
    on_request: Vec<bool>,
    images: Vec<String>,
    max_tool_calls: u32,
}

/// Validated turn input ready to append to a conversation and tool workspace.
pub struct Prepared {
    max_tool_calls: u32,
    /// User message block sequence, including inline text, quotes, and images.
    pub message: SharedItem,
    /// Optional reviewed project instruction snapshot for this turn only.
    pub instructions: Option<SharedItem>,
    /// Optional exact user-role chat guidance captured for this turn only.
    /// It follows project instructions and precedes the user's message.
    pub chat_instructions: Option<SharedItem>,
    /// Detached text file snapshots to copy into the turn workspace.
    pub snapshot: Snapshot,
    /// Optional read-only project root scoped to this turn.
    pub project: Option<Project>,
    /// Optional MCP server selected for discovery on this turn, passed through
    /// verbatim without validating against configured servers.
    pub mcp_server: Option<String>,
    /// Optional explicit plugin selection (`None` selects all installed
    /// plugins), passed through verbatim without validating against installed
    /// plugin names.
    pub plugins: Option<Vec<String>>,
}

impl Prepared {
    /// Maximum Assistant-handled tool invocations across this turn.
    #[must_use]
    pub fn max_tool_calls(&self) -> u32 {
        self.max_tool_calls
    }
}

impl Question {
    /// Default and maximum number of Assistant-handled tool invocations per turn.
    pub const MAX_TOOL_CALLS: u32 = 64;

    /// Start with the user's words and the [`Self::MAX_TOOL_CALLS`] tool budget.
    #[must_use]
    pub fn new(text: String) -> Self {
        Self {
            text,
            quotes: Vec::new(),
            project: None,
            instructions: None,
            chat_instructions: None,
            mcp_server: None,
            plugins: None,
            files: Vec::new(),
            on_request: Vec::new(),
            images: Vec::new(),
            max_tool_calls: Self::MAX_TOOL_CALLS,
        }
    }

    /// Limit Assistant-handled tool invocations across this turn to `limit`.
    /// Denied, unavailable and failed calls count once; nested operations and
    /// multiple permission requests within a call do not count again. Steering
    /// shares this budget. Other error and output limits may stop tools sooner.
    /// After exhaustion, remaining batch calls receive skipped replies and the
    /// model can summarize without tools; a summary is not guaranteed.
    /// A new question starts a fresh budget and can repeat earlier effects.
    ///
    /// # Errors
    /// Rejects values outside 1 through [`Self::MAX_TOOL_CALLS`] before submission.
    /// Invalid values never fall back to the default.
    ///
    /// ```
    /// use assistant_input::Question;
    /// let limit_from_settings = 4;
    /// let question = Question::new("Inspect this project".into())
    ///     .with_max_tool_calls(limit_from_settings)?;
    /// # Ok::<(), &'static str>(())
    /// ```
    pub fn with_max_tool_calls(mut self, limit: u32) -> Result<Self, &'static str> {
        if !(1..=Self::MAX_TOOL_CALLS).contains(&limit) {
            return Err(&INVALID_TOOL_LIMIT);
        }
        self.max_tool_calls = limit;
        Ok(self)
    }

    fn push_file(mut self, name: String, contents: String, on_request: bool) -> Self {
        self.files.push((name, contents));
        self.on_request.push(on_request);
        self
    }

    /// Scope requests for project files to the folder selected in the desktop.
    #[must_use]
    pub fn with_project(mut self, project: Project) -> Self {
        self.project = Some(project);
        self
    }

    /// Share one reviewed project instruction snapshot for this turn only.
    /// The question must also have a [project](Self::with_project). Choose
    /// `/project/AGENTS.md` or `/project/AGENTS.override.md` and up to 32 KiB
    /// of nonblank text. The snapshot grants no tool access. Model replies
    /// can still quote its contents in conversation history.
    #[must_use]
    pub fn with_project_instructions(mut self, path: String, text: String) -> Self {
        self.instructions = Some((path, text));
        self
    }

    /// Capture exact user-role guidance for this turn, after project instructions
    /// and before the message. Tools and steering retain this capture. It grants
    /// no permissions and is not automatically included in future turns, although
    /// replies can still reflect it. Omitting this builder means no chat guidance.
    /// The application owns any saved preference and chooses it for each question.
    ///
    /// # Errors
    /// Rejects blank text or more than [`crate::MAX_TEXT_BYTES`] UTF-8 bytes before
    /// submission. This builder consumes the question even on failure: retain
    /// the submitted input and rebuild after correcting it, or call
    /// [`crate::validate_chat_instructions`] before constructing the question.
    ///
    /// ```
    /// use assistant_input::Question;
    /// let question = Question::new("Explain the change.".into())
    ///     .with_chat_instructions("Keep explanations concise.".into())?;
    /// # Ok::<(), &'static str>(())
    /// ```
    pub fn with_chat_instructions(mut self, text: String) -> Result<Self, &'static str> {
        crate::validate_chat_instructions(&text)?;
        self.chat_instructions = Some(text);
        Ok(self)
    }

    /// Choose one configured MCP server for this turn only. Discovery
    /// can launch a process or contact the server when the turn starts.
    /// Each remote tool call still requires separate approval.
    #[must_use]
    pub fn with_mcp_server(mut self, server: String) -> Self {
        self.mcp_server = Some(server);
        self
    }

    /// Restrict this turn to exact installed plugin names. Empty disables all
    /// model tools, including MCP discovery. Omitting this choice enables all
    /// installed plugins; MCP still needs an explicit server selection.
    #[must_use]
    pub fn with_plugins(mut self, plugins: Vec<String>) -> Self {
        self.plugins = Some(plugins);
        self
    }

    /// Include a named text file in both the prompt and the tool workspace.
    /// Directly shared files may total up to 64 KiB per question. For larger
    /// files, use [`Self::with_tool_file`]. All text files share the
    /// [`Snapshot`] limit of 1 MiB combined; files and images share an
    /// eight-attachment limit. [`Self::prepare`] checks these limits.
    #[must_use]
    pub fn with_file(self, name: String, contents: String) -> Self {
        self.push_file(name, contents, false)
    }

    /// Provide a private copy for approved tools. Initially the model
    /// receives only its name, virtual path and size. Approving a read,
    /// search request can send parts of this file to the model.
    #[must_use]
    pub fn with_tool_file(self, name: String, contents: String) -> Self {
        self.push_file(name, contents, true)
    }

    /// Include a selected passage as context for the model only.
    /// Choose up to eight nonblank passages totaling 64 KiB, separate from
    /// the directly shared file limit. [`Self::prepare`] validates them.
    #[must_use]
    pub fn with_quote(mut self, text: String) -> Self {
        self.quotes.push(text);
        self
    }

    /// Include an inline PNG or JPEG for the model only, with no tool
    /// workspace copy.
    ///
    /// Expects a base64 data URL prefixed with `data:image/png;base64,` or
    /// `data:image/jpeg;base64,` whose decoded bytes match that signature and
    /// include payload beyond the header. Images share the combined 8-attachment
    /// limit with files and may total up to 4 MiB decoded across the turn.
    #[must_use]
    pub fn with_image(mut self, data: String) -> Self {
        self.images.push(data);
        self
    }

    /// Validate and convert pending input into a model message and turn workspace snapshot.
    ///
    /// # Errors
    /// Rejects blank text without an image, oversized text, invalid paths,
    /// unsupported images, conflicting or oversized file attachments,
    /// blank or oversized quoted passages, too many quotes, and invalid
    /// project instructions or instructions without a project.
    pub fn prepare(self) -> Result<Prepared, &'static str> {
        if self.images.is_empty() {
            crate::validate_text(&self.text)?;
        } else {
            crate::validate_text_size(&self.text)?;
        }
        if self.quotes.len() > 8 || self.quotes.iter().map(String::len).sum::<usize>() > 64 * 1024 {
            return Err("Choose up to 8 passages totaling 64 KB or less.");
        }
        if self.files.len() + self.images.len() > MAX_FILES {
            return Err(TOO_MANY_FILES);
        }
        let instructions = if let Some((path, text)) = self.instructions {
            if self.project.is_none()
                || !matches!(
                    path.as_str(),
                    "/project/AGENTS.md" | "/project/AGENTS.override.md"
                )
            {
                return Err("Choose AGENTS.md or AGENTS.override.md in the project root.");
            }
            if text.len() > 32 * 1024 || text.trim().is_empty() || text.contains('\0') {
                return Err("Choose nonempty project instructions up to 32 KiB.");
            }
            Some(SharedItem::user(format!(
                "Project instructions from {path} for this turn only. Tools require separate approval.\n\n{text}"
            )))
        } else {
            None
        };
        let snapshot = Snapshot::new(self.files)?;
        let mut blocks = if self.text.trim().is_empty() {
            Vec::new()
        } else {
            vec![MessageBlock::text(self.text)]
        };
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
        for ((name, contents), on_request) in snapshot.files().zip(self.on_request) {
            if self.project.is_some() && Project::conflicts_with_mount(name) {
                return Err(
                    "Rename the attachment named project before using a project workspace.",
                );
            }
            if on_request {
                blocks.push(MessageBlock::text(format!(
                    "\n\nAttached file: {name} ({} bytes)\nAvailable this turn at /{name}. Plugins may request permission.",
                    contents.len()
                )));
                continue;
            }
            remaining = remaining
                .checked_sub(contents.len())
                .ok_or("Choose files totaling 64 KB or less for direct sharing.")?;
            blocks.push(MessageBlock::text(format!(
                "\n\nAttached file: {name}\nTemporary path for this turn: /{name}\n{contents}"
            )));
        }
        let mut remaining = IMAGE_LIMIT;
        for url in self.images {
            remaining -= image_size(&url, remaining)?;
            blocks.push(MessageBlock::new(BlockContent::Image(ImageSource { url })));
        }
        Ok(Prepared {
            max_tool_calls: self.max_tool_calls,
            message: SharedItem::new(MessageRole::User, blocks),
            instructions,
            chat_instructions: self.chat_instructions.map(SharedItem::user),
            snapshot,
            project: self.project,
            mcp_server: self.mcp_server,
            plugins: self.plugins,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_guidance_validates_at_capture_and_preserves_exact_user_text() {
        let raw_message = "Explain".to_string();
        assert!(
            Question::new(raw_message.clone())
                .with_chat_instructions(" \n".into())
                .is_err()
        );
        let exact = "  Keep examples concise.\r\n用中文。\n";
        let input = Question::new(raw_message)
            .with_chat_instructions(exact.into())
            .unwrap()
            .prepare()
            .unwrap();
        assert_eq!(input.chat_instructions, Some(SharedItem::user(exact)));
        assert_eq!(input.message, SharedItem::user("Explain"));
        assert!(input.instructions.is_none());
        assert!(input.project.is_none());
        assert!(input.snapshot.files().next().is_none());
        assert!(
            Question::new("Next".into())
                .prepare()
                .unwrap()
                .chat_instructions
                .is_none()
        );
    }

    #[test]
    fn tool_limit_validates_dynamic_settings_without_defaulting_invalid_values() {
        for configured in [
            None,
            Some(0),
            Some(1),
            Some(4),
            Some(64),
            Some(65),
            Some(u32::MAX),
        ] {
            let question = Question::new("Inspect".into());
            let result = match configured {
                None => Ok(question),
                Some(limit) => question.with_max_tool_calls(limit),
            };
            if let Some(0 | 65 | u32::MAX) = configured {
                assert_eq!(result.err(), Some("Choose a tool-call limit from 1 to 64."));
            } else {
                let prepared = result.unwrap().prepare().unwrap();
                assert_eq!(prepared.max_tool_calls(), configured.unwrap_or(64));
                assert_eq!(prepared.message.visible_text(), "Inspect");
            }
        }
    }

    #[test]
    fn instructions_require_a_project_root_file_and_a_bounded_text_snapshot() {
        let project = || Project::new("unused".into());
        let input = || Question::new("Check".into()).with_project(project());
        let path = "/project/AGENTS.md";
        assert!(input().prepare().unwrap().instructions.is_none());
        assert!(
            Question::new("Check".into())
                .with_project_instructions(path.into(), "Use tabs".into())
                .prepare()
                .is_err()
        );
        for invalid in [
            "AGENTS.md",
            "/project/docs/AGENTS.md",
            "/project/../AGENTS.md",
            "/project/README.md",
            "/project/agents.md",
        ] {
            assert!(
                input()
                    .with_project_instructions(invalid.into(), "Use tabs".into())
                    .prepare()
                    .is_err()
            );
        }
        let limit = "é".repeat(16 * 1024);
        for invalid in [
            String::new(),
            " \r\n".into(),
            "a\0b".into(),
            format!("{limit}!"),
        ] {
            assert!(
                input()
                    .with_project_instructions(path.into(), invalid)
                    .prepare()
                    .is_err()
            );
        }
        for file in [path, "/project/AGENTS.override.md"] {
            let prepared = input()
                .with_project_instructions(file.into(), limit.clone())
                .prepare()
                .unwrap();
            let context = prepared.instructions.unwrap();
            assert_eq!(context.role(), MessageRole::User);
            assert!(context.visible_text().contains(file));
            assert!(context.visible_text().ends_with(&limit));
            assert_eq!(prepared.message.visible_text(), "Check");
            assert_eq!(prepared.snapshot.files().count(), 0);
        }
    }

    #[test]
    fn plugin_and_server_selection_stay_out_of_prompt_and_files() {
        let question = Question::new("Look up this item".into());
        assert!(question.mcp_server.is_none());
        assert_eq!(question.plugins, None);
        let input = question
            .with_plugins(vec![])
            .with_mcp_server("chosen".into())
            .prepare()
            .unwrap();
        assert_eq!(input.plugins, Some(vec![]));
        assert_eq!(input.mcp_server.as_deref(), Some("chosen"));
        assert_eq!(input.message.visible_text(), "Look up this item");
        assert_eq!(input.snapshot.files().count(), 0);
    }

    #[test]
    fn quote_only_the_selected_lines_without_creating_tool_files() {
        let question = || Question::new("Explain this".into());
        let input = question().with_quote("one\ntwo".into()).prepare().unwrap();
        assert_eq!(
            input.message.visible_text(),
            "Explain this\n\nSelected text:\n> one\n> two"
        );
        assert_eq!(input.snapshot.files().count(), 0);
        assert!(question().with_quote("  ".into()).prepare().is_err());
        let too_many = (0..9).fold(question(), |q, _| q.with_quote("word".into()));
        assert!(too_many.prepare().is_err());
        let total = question().with_quote("é".repeat(32 * 1024));
        assert!(total.with_quote("a".into()).prepare().is_err());
    }

    #[test]
    fn only_inline_images_reach_the_model_and_never_the_tool_workspace() {
        let jpeg = "data:image/jpeg;base64,/9j/4A==";
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        let input = Question::new("Explain".into())
            .with_image(png.into())
            .prepare()
            .unwrap();
        assert_eq!(input.message.visible_text(), "Explain");
        assert_eq!(input.snapshot.files().count(), 0);
        assert_eq!(image_size(jpeg, 4), Ok(4));
        assert_eq!(image_size(jpeg, 3), Err(LARGE_IMAGE));
        for invalid in [
            "https://example.com/file.png",
            "file:///private.png",
            "data:image/png;base64,/9j/4A==",
            "data:image/jpeg;base64,/9j/",
            "data:image/jpeg;base64,***",
            "data:image/svg+xml;base64,/9j/4A==",
        ] {
            assert_eq!(image_size(invalid, IMAGE_LIMIT), Err(INVALID_IMAGE));
        }
    }

    #[test]
    fn image_only_input_keeps_order_without_inventing_text_or_bypassing_limits() {
        let jpeg = "data:image/jpeg;base64,/9j/4A==";
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        for text in ["", " \n\t\u{85}"] {
            let prepared = Question::new(text.into())
                .with_image(png.into())
                .with_image(jpeg.into())
                .prepare()
                .unwrap();
            assert_eq!(prepared.message.visible_text(), "");
            assert_eq!(prepared.message.blocks.len(), 2);
            for (block, expected) in prepared.message.blocks.iter().zip([png, jpeg]) {
                assert_eq!(
                    block.kind,
                    BlockContent::Image(ImageSource {
                        url: expected.into()
                    })
                );
            }
            assert_eq!(prepared.snapshot.files().count(), 0);
            assert!(crate::validate_text(text).is_err());
            assert!(Question::new(text.into()).prepare().is_err());
            assert!(
                Question::new(text.into())
                    .with_file("note.txt".into(), "Only text".into())
                    .prepare()
                    .is_err()
            );
            assert!(
                Question::new(text.into())
                    .with_quote("Only quote".into())
                    .prepare()
                    .is_err()
            );
        }
        let too_long = Question::new(" ".repeat(crate::MAX_TEXT_BYTES + 1)).with_image(png.into());
        assert_eq!(
            too_long.prepare().err(),
            Some("Shorten your message to 64 KB or less.")
        );
        assert_eq!(
            Question::new(String::new())
                .with_image("invalid".into())
                .prepare()
                .err(),
            Some(INVALID_IMAGE)
        );
        let too_many = (0..9).fold(Question::new(String::new()), |question, _| {
            question.with_image(jpeg.into())
        });
        assert_eq!(too_many.prepare().err(), Some(TOO_MANY_FILES));
    }

    #[test]
    fn project_mount_collision_is_rejected_only_with_a_project() {
        let project = || Project::new("unused".into());
        for name in ["project", "Project"] {
            assert!(
                Question::new("Check".into())
                    .with_file(name.into(), "note".into())
                    .prepare()
                    .is_ok()
            );
            assert!(
                Question::new("Check".into())
                    .with_tool_file(name.into(), "note".into())
                    .prepare()
                    .is_ok()
            );
            assert_eq!(
                Question::new("Check".into())
                    .with_project(project())
                    .with_file(name.into(), "note".into())
                    .prepare()
                    .err(),
                Some("Rename the attachment named project before using a project workspace.")
            );
            assert_eq!(
                Question::new("Check".into())
                    .with_project(project())
                    .with_tool_file(name.into(), "note".into())
                    .prepare()
                    .err(),
                Some("Rename the attachment named project before using a project workspace.")
            );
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
        let input = snapshot("hello.rs", "fn main() {}").unwrap();
        assert_eq!(
            input.snapshot.files().next(),
            Some(("hello.rs", "fn main() {}"))
        );
        assert_eq!(input.message.role(), MessageRole::User);
        assert_eq!(
            input.message.visible_text(),
            "Read this\n\nAttached file: hello.rs\nTemporary path for this turn: /hello.rs\nfn main() {}"
        );
    }

    #[test]
    fn on_request_metadata_leaves_the_tool_choice_to_the_prompt() {
        let input = Question::new("Use Read to show the first line.".into())
            .with_tool_file("sample.txt".into(), "private\n".into())
            .prepare()
            .unwrap();
        assert_eq!(
            input.message.visible_text(),
            "Use Read to show the first line.\n\nAttached file: sample.txt (8 bytes)\n\
             Available this turn at /sample.txt. Plugins may request permission."
        );
    }

    #[test]
    fn tool_files_only_expose_metadata_before_review() {
        let question = || Question::new("Compare".into());
        let input = question()
            .with_file("small.txt".into(), "included".into())
            .with_tool_file("large.txt".into(), "private\n".repeat(81920))
            .prepare()
            .unwrap();
        let text = input.message.visible_text();
        assert!(text.contains("included"));
        assert!(text.contains("655360 bytes"));
        assert!(text.contains("/large.txt"));
        assert!(!text.contains("private"));
        assert_eq!(input.snapshot.files().last().unwrap().1.len(), 655_360);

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
