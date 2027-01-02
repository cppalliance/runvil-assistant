//! The wire contract for the embedded chat client.
//!
//! ## Invariants
//!
//! - **Role:** Tier 0: Foundations - shared wire vocabulary for client
//!   commands, host events, recovery envelopes, and workspace snapshots.
//! - **Allowed workspace dependencies:** Standalone at runtime (only `serde`),
//!   with `assistant-input` permitted in `[dev-dependencies]` to lock wire byte
//!   bounds to input validation limits.
//! - **Core guarantees:** Pure data definitions free of I/O, async runtimes,
//!   storage, and transport. Regenerate `ui/src/protocol.ts` via
//!   `cargo test --locked -p assistant-protocol` with `UPDATE_ASSISTANT_TYPES`
//!   set to 1 and update `ui/src/transport/socket-events.ts` in lockstep. Work
//!   and approvals bind to exact `TurnKey` and `ApprovalKey` identities, while
//!   `TurnEvent::Preview` and `TurnEvent::ToolProgress` stay out of durable
//!   replay cursors (`Recovery::seen`). Payloads carry explicit snapshots or
//!   virtual `/project` paths rather than host filesystem paths, and new
//!   client-device preferences stay in `ui/src/shell/` rather than `Drafts`.

use std::num::NonZeroU32;

use serde::{Deserialize, Serialize};

/// First frame from the authorized webview.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Hello {
    /// Per-launch credential, never placed in a URL.
    pub token: String,
    /// Load the durable transcript before resuming live turns.
    #[serde(default)]
    pub history: bool,
    /// Latest turn in each chat to rejoin after a lost connection.
    #[serde(default)]
    pub recover: Vec<Recovery>,
}

/// Maximum simultaneous active chats and recovery requests on one connection.
/// Completed conversations do not consume active capacity.
pub const MAX_RECOVERED_CHATS: usize = 64;

/// Maximum number of saved idle follow-up texts in one editor snapshot.
pub const MAX_IDLE_DRAFTS: usize = 64;

/// Maximum chats retaining plain queued messages in an editor snapshot.
pub const MAX_SAVED_QUEUES: usize = 64;

/// Waiting messages and unresolved submitted references retained per chat.
/// This does not change the eight-message waiting queue limit.
pub const MAX_SAVED_QUEUED_MESSAGES: usize = 16;

/// Maximum serialized size of one incoming client command frame in bytes.
/// Prompt and quotes each allow 64 KiB, text snapshots 1 MiB before
/// JSON escaping, plus 4 MiB of images before base64 encoding.
pub const MAX_COMMAND: usize = 13 * 1024 * 1024;

/// One independent replay request. A missing turn does not affect other chats.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Recovery {
    /// Exact chat and turn identity.
    pub key: TurnKey,
    /// Number of recorded events applied, excluding `Preview` and `ToolProgress`.
    #[serde(default)]
    pub seen: u32,
    /// Include submitted input when rebuilding an empty transcript (`seen == 0`).
    #[serde(default)]
    pub restore: bool,
}

/// Identity of a turn within a conversation.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct TurnKey {
    /// Conversation selected at submission.
    pub thread: String,
    /// Unique request id within that thread.
    pub id: String,
}

/// A recognized provider reason for a committed incomplete answer.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum IncompleteReason {
    /// The provider reported an output token limit.
    TokenLimit,
    /// The provider reported that content filtering interrupted the answer.
    ContentFilter,
}

/// The authoritative visible answer, including partial completions.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Reply {
    /// Originating turn.
    pub id: String,
    /// Final public answer, replacing streamed previews.
    pub text: String,
    /// Whether generation stopped before a normal end.
    pub partial: bool,
    /// Recognized provider reason, present only for an incomplete answer.
    /// None means no recognized reason was recorded, including older replies.
    /// `partial` remains the authority for finality and queue behavior.
    #[serde(default, rename = "incompleteReason")]
    pub incomplete_reason: Option<IncompleteReason>,
    /// Time from turn start to completion, including waits for approval.
    #[serde(rename = "elapsedMs")]
    pub elapsed_ms: u32,
    /// Normalized token total supplied by Runvil for the last inference.
    /// It may be reported or derived from incomplete provider metadata;
    /// this is not an aggregate across the turn.
    pub tokens: Option<u32>,
    /// Effective context capacity for this deployment.
    pub window: Option<u32>,
}

/// Actual metadata of an installed Runvil plugin, without server discovery.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct InstalledPlugin {
    /// Exact identity used in plugin selection.
    pub name: String,
    /// Version reported by the installed plugin.
    pub version: String,
}

/// Static, model-independent summary of one installed tool.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PluginToolSummary {
    /// Exact local tool name in this pack.
    pub name: String,
    /// Optional display title supplied by the plugin.
    pub title: Option<String>,
    /// Installed tool description, without schema or runtime resources.
    pub description: String,
}

/// An accepted pack and its statically advertised tools.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PluginPackSummary {
    /// Fully qualified accepted pack name.
    pub name: String,
    /// Installed pack description.
    pub description: String,
    /// Static catalog only; no remote discovery or model rendering.
    pub tools: Vec<PluginToolSummary>,
}

/// Read-only installed metadata, bounded to 256 KiB when serialized as UTF-8 JSON.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PluginDetails {
    /// Exact identity from the installed plugin list.
    pub name: String,
    /// Version supplied by the same installation.
    pub version: String,
    /// Accepted packs owned by this exact installed plugin.
    pub packs: Vec<PluginPackSummary>,
}

/// Bounded inspection failures; retrying never invokes a tool or model.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum PluginDetailsError {
    /// No installed plugin has the requested identity.
    NotFound,
    /// Catalog query, worker capacity or deadline prevented inspection.
    Unavailable,
    /// Complete serialized details exceed the display limit; nothing was truncated.
    TooLarge,
}

/// Complete details or an explicit failure for one inspection attempt.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PluginDetailsResult {
    /// Installed metadata was read without starting a run.
    Ready {
        /// The exact inspected plugin, including its identity.
        plugin: PluginDetails,
    },
    /// The installed list and draft selection remain unchanged.
    Failed {
        /// Typed reason suitable for local UI wording.
        error: PluginDetailsError,
    },
}

/// Unsent text and its composer settings.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Draft {
    /// Chat identity.
    pub id: String,
    /// Unsent prompt.
    pub text: String,
    /// Selected Runvil model.
    pub model: String,
    /// Optional name assigned by the user.
    pub title: Option<String>,
    /// Requested reasoning level.
    pub effort: Option<String>,
    /// Generated-token limit for each model request; None uses model defaults.
    #[serde(rename = "maxTokens")]
    pub max_tokens: Option<NonZeroU32>,
    /// Tool invocations allowed across one turn; None uses the application default.
    #[serde(rename = "maxToolCalls")]
    pub max_tool_calls: Option<NonZeroU32>,
    /// Current chat guidance, including an instruction-only unsent draft.
    /// None clears the preference; accepted text is preserved exactly.
    #[serde(rename = "chatInstructions")]
    pub chat_instructions: Option<String>,
    /// Exact installed plugin names. None enables all; an empty list enables none.
    pub plugins: Option<Vec<String>>,
    /// Registered project identifier, if any.
    pub project: Option<String>,
    /// Whether to show the draft in the pinned list.
    pub pinned: bool,
}

/// Preferred color scheme; System follows the operating system.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    /// Always use the light scheme.
    Light,
    /// Always use the dark scheme.
    #[default]
    Dark,
    /// Follow the operating system's color scheme.
    System,
}

/// Keyboard gesture for submitting an idle composer's message.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum SendKey {
    /// Enter sends; Shift+Enter inserts a line break.
    #[default]
    Enter,
    /// Ctrl+Enter sends; Enter inserts a line break.
    CtrlEnter,
}

/// Taskbar signals for an unfocused window. Activity remains available in every mode.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TaskbarAttention {
    /// Signal approvals and completed, incomplete or failed replies.
    #[default]
    All,
    /// Signal only approvals that need a decision.
    Approvals,
    /// Do not request taskbar attention.
    Off,
}

/// Window preferences saved alongside drafts.
#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Appearance {
    /// Preferred color scheme.
    pub theme: Theme,
    /// Gesture for sending a message while no turn is running.
    pub send_key: SendKey,
    /// Taskbar signals; older profiles retain approvals and completions.
    #[serde(default)]
    pub taskbar_attention: TaskbarAttention,
    /// Collapse the pinned chats.
    pub hide_pinned: bool,
    /// Collapse project folders.
    pub hide_projects: bool,
    /// Project identifiers in sidebar order.
    pub pinned_projects: Vec<String>,
}

/// Current preferences for a chat with submitted turns. This is not proof
/// that history exists and never grants authority to create or resume work.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct ChatSettings {
    /// Exact chat identity.
    pub id: String,
    /// User-assigned title; None derives the label from the first prompt.
    pub title: Option<String>,
    /// Whether the chat belongs in the pinned list when visible.
    pub pinned: bool,
    /// Current guidance for future turns, independent of historical captures.
    /// An absent setting means no guidance, never the last submitted value.
    #[serde(rename = "chatInstructions")]
    pub chat_instructions: Option<String>,
}

/// Plain follow-up text saved while its conversation is idle. Its submission
/// identity is allocated before Send and must never be replayed automatically.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct IdleDraft {
    /// Exact existing conversation identity; this record cannot create history.
    pub thread: String,
    /// Identity reserved by the client for its next explicit submission.
    pub submission: String,
    /// User-authored text only, excluding attachments, quotes and queue entries.
    pub text: String,
}

/// A point-in-time receipt observation, not an execution or completion outcome.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum SubmissionState {
    /// No receipt existed at the recovery boundary. Never authorizes replay.
    Unused,
    /// The identity was consumed, possibly before any public input was recorded.
    Used,
    /// Storage could not establish whether the identity was consumed.
    Unavailable,
}

/// Receipt state for an exact saved submission. Text stays in its editor snapshot.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SubmissionRecovery {
    /// Exact conversation identity.
    pub thread: String,
    /// Exact saved submission identity.
    pub submission: String,
    /// Receipt observation; used text stays available until input is visible.
    pub state: SubmissionState,
}

/// One saved plain message, including a possibly unacknowledged send attempt.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct SavedQueuedText {
    /// Exact row identity, text and captured plugin selection.
    pub message: QueuedText,
    /// Held after a send attempt, uncertain receipt or conflicting live snapshot.
    /// This does not establish sending, admission or execution. Only history
    /// evidence or explicit user action can settle this reference.
    pub reference: bool,
}

/// Retained queue records in user order. Restoring these never submits work.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct SavedQueue {
    /// Exact conversation identity.
    pub thread: String,
    /// Waiting rows and unresolved references, bounded separately from live work.
    pub rows: Vec<SavedQueuedText>,
}

/// The saved workspace summary, excluding attachment contents.
#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Drafts {
    /// Unsent chats in display order.
    pub items: Vec<Draft>,
    /// Complete cosmetic settings for chats with submitted turns, including
    /// entries whose history has not arrived yet. Default settings may be omitted.
    #[serde(default, rename = "chatSettings")]
    pub chat_settings: Vec<ChatSettings>,
    /// Complete idle follow-up text snapshot, including entries awaiting history.
    #[serde(default, rename = "idleDrafts")]
    pub idle_drafts: Vec<IdleDraft>,
    /// Complete plain queue snapshot, retaining unseen and uncertain records.
    #[serde(default, rename = "queuedDrafts")]
    pub queued_drafts: Vec<SavedQueue>,
    /// Index of the selected draft.
    pub selected: Option<u32>,
    /// Persistent window preferences.
    pub appearance: Appearance,
}

/// An opaque project handle with a display name. Paths stay in Rust.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Project {
    /// Opaque registration id.
    pub id: String,
    /// Display label approved for use in permission dialogs.
    pub name: String,
}

/// Direct child of a folder in the desktop project browser.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProjectEntry {
    /// Single path component, relative to the requested folder.
    pub name: String,
    /// Whether the entry can be expanded.
    pub directory: bool,
}

/// One enabled MCP server in local settings. No network probe is performed.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    /// User-configured name.
    pub name: String,
    /// Runvil could not resolve the local configuration for this server.
    pub configuration_error: bool,
}

/// An explicit in-memory copy sent with a prompt.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Attachment {
    /// Include a text copy directly in the model input.
    Text {
        /// Display name.
        name: String,
        /// Visible text.
        text: String,
    },
    /// Share only the name until a tool is approved.
    ToolFile {
        /// Display name.
        name: String,
        /// Visible text.
        text: String,
    },
    /// Include inline image data.
    Image {
        /// Image data URL.
        data: String,
    },
}

/// A user-selected copy of the project instructions for a single turn.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Instructions {
    /// Virtual project path shown to the user.
    pub path: String,
    /// Exact reviewed text. The server never reopens the path on submission.
    pub text: String,
}

/// The submitted user message and its explicit context. The server keeps
/// the latest copy in memory for a window that loses its transcript.
#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct TurnInput {
    /// Conversation identifier.
    pub thread: String,
    /// Project scope for this operation.
    pub project: Option<String>,
    /// Identifier of the corresponding request or resource.
    pub id: String,
    /// Runvil model selector.
    pub model: String,
    /// Requested reasoning level.
    pub effort: Option<String>,
    /// Frozen per-request generation limit, including reasoning where counted.
    /// None uses model defaults; this is not a whole-turn or spending limit.
    #[serde(rename = "maxTokens")]
    pub max_tokens: Option<NonZeroU32>,
    /// Frozen Assistant-handled tool invocation budget across this turn,
    /// including steering. None uses the application default. Server admission
    /// rejects overrides above the application maximum before reserving this ID.
    #[serde(rename = "maxToolCalls")]
    pub max_tool_calls: Option<NonZeroU32>,
    /// Exact installed plugin names. None enables all; an empty list enables none.
    pub plugins: Option<Vec<String>>,
    /// Enabled Runvil MCP server chosen explicitly for this turn.
    pub mcp: Option<String>,
    /// Explicit context for this turn only.
    pub instructions: Option<Instructions>,
    /// Exact chat guidance captured when this turn starts. Immutable across tools
    /// and steering; retained for read-only history even after a failure. None
    /// means no guidance. This does not save or restore the current preference.
    #[serde(rename = "chatInstructions")]
    pub chat_instructions: Option<String>,
    /// User message.
    pub prompt: String,
    #[serde(default)]
    /// Quoted excerpts.
    pub quotes: Vec<String>,
    #[serde(default)]
    /// Explicit input copies.
    pub files: Vec<Attachment>,
}

/// One queued plain-text message. Restoring it never submits it.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct QueuedText {
    /// Stable row identity, also used as the steering request identifier.
    pub id: String,
    /// Committed message without attachments or quoted passages.
    pub text: String,
    /// Selection captured when this message was queued, not when it starts.
    pub plugins: Option<Vec<String>>,
}

/// Unsent text that stays with the window, separate from the model request.
#[derive(Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct PendingMessages {
    /// Unsent composer text.
    pub text: String,
    /// Remaining plain-text messages in display order.
    pub queue: Vec<QueuedText>,
}

/// Rebuild a turn on the original server without submitting it again.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RestoredTurn {
    /// Original settings and user input, without provider credentials.
    pub input: TurnInput,
    /// Unsent composer text held in memory for this turn only.
    pub follow_up: String,
    /// Restore these messages in order and pause before replaying events.
    pub queue: Vec<QueuedText>,
    /// Admitted row to reconcile with Steered during turn replay.
    pub steering: Option<String>,
    /// Time since turn start, frozen when the turn ends.
    pub elapsed_ms: u32,
}

/// One completed turn restored for display, never for execution.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct HistoricalTurn {
    /// Original displayable input. Project instructions are omitted; captured
    /// chat guidance remains available for read-only inspection.
    pub input: TurnInput,
    /// Ordered committed public events.
    pub events: Vec<TurnEvent>,
    /// Recorded elapsed time, zero if interrupted before timing was recorded.
    pub elapsed_ms: u32,
}

/// Exact terminal frontier and manual edit observed by a reader.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct ReadRevision {
    /// Latest committed terminal turn, or none before any terminal.
    pub terminal: Option<String>,
    /// Opaque edit identity; pass back unchanged.
    pub edit: String,
}

/// Why a chat needs attention, independent of approvals.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ReadAttention {
    /// All observed terminal work is acknowledged.
    Read,
    /// A committed result is not acknowledged.
    Result,
    /// The user explicitly requested a reminder.
    Reminder,
}

/// Confirmed read state of one chat.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ReadState {
    /// Exact conversation identity.
    pub thread: String,
    /// Revision for the next deliberate operation.
    pub revision: ReadRevision,
    /// Current attention policy.
    pub attention: ReadAttention,
}

/// A chat whose read state is known, or explicitly unavailable.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReadStatus {
    /// Confirmed state; never a pending write.
    Available {
        /// Confirmed fields.
        #[serde(flatten)]
        state: ReadState,
    },
    /// Missing evidence must not be interpreted as read.
    Unavailable {
        /// Exact conversation identity.
        thread: String,
    },
}

/// Replacement snapshot. Omitted chats are absent, not implicitly read.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ReadSnapshot {
    /// Current eligible chats, including explicit unavailable entries.
    pub states: Vec<ReadStatus>,
}

/// Explicit revision-bound read intent.
#[derive(Clone, Copy, Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ReadOperation {
    /// Acknowledge the captured terminal and clear its reminder.
    Read,
    /// Set a fresh manual reminder, even when already unread.
    Unread,
}

/// Safe reasons a read-state operation was not confirmed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ReadUnavailable {
    /// Chat is absent.
    Missing,
    /// Committed terminal head cannot be established.
    History,
    /// Receipt storage is unavailable.
    Storage,
    /// Bounded command capacity is occupied.
    Busy,
}

/// Acknowledgment of one attempt. Never replay automatically after uncertainty.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReadStateResult {
    /// Replacement succeeded; newer work may still be unread.
    Saved {
        /// Feedback snapshot after saving; may be stale. The state stream owns rendering.
        state: ReadState,
    },
    /// Captured revision is stale. No edit was applied.
    Changed {
        /// Current projection; require a fresh gesture.
        state: ReadState,
    },
    /// No save was confirmed.
    Unavailable {
        /// Safe diagnosis.
        reason: ReadUnavailable,
    },
}

/// Requests from the UI after the authenticated handshake.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Command {
    /// Save an explicit read or unread mark at the observed revision.
    SetReadState {
        /// Fresh request identity for feedback only.
        request: String,
        /// Exact conversation identity.
        thread: String,
        /// Observed state; never substitute a refreshed revision on retry.
        expected: ReadRevision,
        /// Desired operation.
        operation: ReadOperation,
    },
    /// Inspect one installed plugin without additional Host attachment or execution.
    InspectPlugin {
        /// Fresh UUID for this attempt; also used to cancel and correlate the result.
        id: String,
        /// Exact identity from Ready.plugins.
        name: String,
    },
    /// Stop waiting for the matching inspection; synchronous catalog work may finish later.
    CancelPluginInspection {
        /// Only this request may be canceled; a later request is unaffected.
        id: String,
    },
    /// Inspect reasoning levels for one model.
    Inspect {
        /// Runvil model selector.
        model: String,
    },
    /// Read configured server names locally without contacting the servers.
    ListMcpServers {
        /// Identifier of the open picker.
        id: String,
    },
    /// Fetch models for a provider.
    Browse {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Configured provider.
        provider: String,
    },
    /// Cancel the pending catalog request.
    CancelBrowse,
    /// Search file names in the selected project.
    FindFiles {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Project scope for this operation.
        project: String,
        /// Search string.
        query: String,
    },
    /// Stop searching for mentions.
    CancelFindFiles,
    /// Expand one folder for the local Files panel.
    ListFolder {
        /// Request identifier.
        id: String,
        /// Registered project.
        project: String,
        /// Virtual folder under /project.
        path: String,
    },
    /// Read one explicitly opened UTF-8 text file or PNG/JPEG image into the panel.
    PreviewFile {
        /// Request identifier.
        id: String,
        /// Registered project.
        project: String,
        /// Virtual file under /project.
        path: String,
    },
    /// Release outstanding requests when the panel is closed.
    CancelFiles,
    /// Register a host directory selected by the client.
    AddProject {
        /// Host filesystem path to register.
        path: String,
    },
    /// Change the display label without touching the folder.
    RenameProject {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Display name.
        name: String,
    },
    /// Unregister a folder without deleting files.
    RemoveProject {
        /// Identifier of the corresponding request or resource.
        id: String,
    },
    /// Replace the current editor's draft snapshot. Each draft needs a unique UUID.
    Remember {
        /// Saved editor state.
        drafts: Drafts,
    },
    /// Forget an unsent draft or conversation, including its replay data.
    Delete {
        /// Stable ID shared by the draft and its conversation.
        thread: String,
    },
    /// Hide or restore an idle conversation without changing its history.
    /// Repeating the same desired state is safe; never replay automatically.
    SetArchive {
        /// Exact conversation identity from history.
        thread: String,
        /// Desired membership in the archived chat list.
        archived: bool,
    },
    /// Enable interactive approvals when every chat is idle. Already enabled
    /// succeeds without changing work. Never resend automatically after a lost
    /// reply; `Ready` and `ApprovalMode` report the authoritative mode.
    EnableApprovals,
    /// Submit a fresh turn.
    Ask(TurnInput),
    /// Submit one message while retaining the rest of the queue and draft.
    AskQueued {
        /// The only message to submit.
        input: TurnInput,
        /// In-memory recovery state, excluded from model input and history.
        remaining: PendingMessages,
    },
    /// Replace the unsent text for recovery without submitting or steering.
    RememberFollowUp {
        /// Active thread and turn that own this draft.
        key: TurnKey,
        /// Up to 64 KiB of UTF-8 text. Empty clears the draft.
        text: String,
        /// Replace up to eight plain-text rows. Null keeps the previous queue.
        queue: Option<Vec<QueuedText>>,
    },
    /// Answer a single outstanding approval.
    Decide {
        /// Expected conversation and turn.
        key: TurnKey,
        /// One-based tool step within this turn.
        step: u32,
        /// Permission question within this invocation.
        request: u32,
        /// User choice for this operation.
        decision: Decision,
    },
    /// Redirect the current turn with one queued plain-text message.
    Steer {
        /// Expected conversation and turn.
        key: TurnKey,
        /// Unique identifier of this instruction within the turn.
        request: String,
        /// New user instruction to apply before the next model request.
        text: String,
    },
    /// Cancel one turn explicitly.
    Stop {
        /// Expected conversation and turn.
        key: TurnKey,
    },
}

/// An explicit response to the currently pending request.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    /// Decline this call and let the model continue.
    Deny,
    /// Approve just this reviewed operation.
    Once,
    /// Approve this operation and remaining requests in this exact live turn.
    /// Only [`TurnEvent::ApprovalsForTurn`] confirms the scope; it never survives restart.
    Turn,
    /// Approve this and subsequent requests until restart or explicit re-enabling.
    DisableApprovals,
}

/// Reported tool result after approval or denial.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// The plugin returned normally.
    Completed,
    /// The operation ended with an error.
    Failed,
    /// The user denied execution.
    Declined,
}

/// Local file content for the Files panel, never submitted to a model.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PreviewContent {
    /// Original UTF-8 source with tabs and line endings preserved.
    Text {
        /// Complete text up to 1 MiB.
        text: String,
    },
    /// A PNG or JPEG selected by its file signature. The window decodes it.
    Image {
        /// Data URL containing the original bytes, limited to 4 MiB before encoding.
        data: String,
    },
}

/// Session and workspace updates independent of turn progress.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ServerEvent {
    /// Authoritative replacement read-state projection.
    ReadStates {
        /// Confirmed states, including unjoined chats.
        snapshot: ReadSnapshot,
    },
    /// Feedback for one read-state attempt; the snapshot stream owns rendering.
    ReadStateResult {
        /// Matching request identity.
        request: String,
        /// Exact conversation identity.
        thread: String,
        /// Typed save outcome.
        result: ReadStateResult,
    },
    /// Read-only result for the matching plugin inspection attempt.
    PluginDetails {
        /// UUID supplied by the requester.
        id: String,
        /// Exact requested plugin identity, including on failure.
        name: String,
        /// Complete bounded metadata or a typed failure.
        result: PluginDetailsResult,
    },
    /// An inert historical turn, delivered before live recovery.
    History {
        /// Durable input and public facts.
        turn: HistoricalTurn,
    },
    /// All requested historical turns have been delivered.
    HistoryComplete,
    /// A durable transcript could not be restored. Submission stays blocked.
    HistoryError {
        /// Safe diagnosis without private data.
        message: String,
    },
    /// Contents of a single project folder.
    Folder {
        /// Request identifier.
        id: String,
        /// Direct children in display order, or null on failure.
        entries: Option<Vec<ProjectEntry>>,
        /// Safe display message on failure.
        error: Option<String>,
    },
    /// Local preview, independent of any conversation or model input.
    FilePreview {
        /// Request identifier.
        id: String,
        /// Complete text or image content, or null on failure.
        content: Option<PreviewContent>,
        /// Safe display message on failure.
        error: Option<String>,
    },
    /// Results for a local mention search.
    FileMatches {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Matching paths, or null on failure.
        paths: Option<Vec<String>>,
    },
    /// Local server choices for this picker only.
    McpServers {
        /// Picker request identifier.
        id: String,
        /// Enabled servers, or null when settings are unavailable.
        servers: Option<Vec<McpServer>>,
    },
    /// Available reasoning options for the model.
    Levels {
        /// Runvil model selector.
        model: String,
        /// Supported reasoning levels.
        levels: Vec<String>,
    },
    /// Result of registering a project folder.
    ProjectPicked {
        /// Newly registered project, or null when registration failed.
        project: Option<Project>,
        /// True when registration failed.
        failed: bool,
    },
    /// Result of changing a display label.
    ProjectRenamed {
        /// Updated project handle, or null when the project was busy or the new name was rejected.
        project: Option<Project>,
    },
    /// Result of unregistering a folder.
    ProjectRemoved {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// True confirms in-memory removal. Persistence failures are reported
        /// separately. False does not resolve a previous unacknowledged attempt.
        removed: bool,
    },
    /// Authentication succeeded. Missed activity follows this frame.
    Ready {
        /// Confirmed read states before history rendering.
        #[serde(rename = "readStates")]
        read_states: ReadSnapshot,
        /// Running turns discovered during a full transcript load.
        active: Vec<TurnKey>,
        /// Archived conversation identities, applied before rendering history.
        #[serde(rename = "archivedThreads")]
        archived_threads: Vec<String>,
        /// Observations for the exact idle drafts in this frame's saved snapshot.
        /// Restore only after history and active-turn recovery have settled.
        #[serde(rename = "idleDraftRecovery")]
        idle_draft_recovery: Vec<SubmissionRecovery>,
        /// Receipt observations for exact saved queue row identities.
        #[serde(rename = "queuedDraftRecovery")]
        queued_draft_recovery: Vec<SubmissionRecovery>,
        /// Whether interactive approval is disabled for this process.
        #[serde(rename = "approvalsDisabled")]
        approvals_disabled: bool,
        /// Registered workspace labels.
        projects: Vec<Project>,
        /// Saved editor state.
        drafts: Option<Drafts>,
        /// Whether the latest save failed.
        unsaved: bool,
        /// Actual installed plugin identities, without connecting MCP servers.
        plugins: Vec<InstalledPlugin>,
        /// Configured Runvil providers.
        providers: Vec<String>,
        /// Saved Runvil role names mapped to their configured model selectors.
        models: std::collections::BTreeMap<String, String>,
    },
    /// Recovery result for one requested key, before any of its replay events.
    /// A null resume explicitly means unavailable; other chats remain usable.
    Resumed {
        /// Requested chat and turn identity.
        key: TurnKey,
        /// Matching turn available for continued delivery.
        resume: Option<Resume>,
        /// Submitted input when resume is present and the caller requested restore with seen == 0.
        restore: Option<Box<RestoredTurn>>,
    },
    /// Authoritative process-local interactive approval mode, after a change
    /// or as confirmation of an explicit enable request.
    ApprovalMode {
        /// All pending and future requests are automatically approved.
        disabled: bool,
    },
    /// Result of explicitly enabling interactive approvals. Success is preceded
    /// by `ApprovalMode` with disabled=false. This result must not overwrite a
    /// newer mode notification; reconnect observes current state through `Ready`.
    EnableApprovalsResult {
        /// Safe rejection explanation; null confirms the operation succeeded.
        /// Rejection leaves mode and work unchanged; retry after chats are idle.
        error: Option<String>,
    },
    /// Provider model list or a failed lookup.
    Catalog {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Discovered model selectors mapped to context window tokens (null when unknown), or null on lookup failure.
        models: Option<std::collections::BTreeMap<String, Option<u32>>>,
    },
    /// An update about the last draft save.
    Storage {
        /// Whether the latest save failed.
        unsaved: bool,
    },
    /// Correlated result of setting archive membership. A null error confirms
    /// in-memory acceptance, not a completed disk write. Storage reports save
    /// failures separately; repeating the same request schedules another save.
    ArchiveResult {
        /// Exact conversation identity from the request.
        thread: String,
        /// Requested state, confirmed only when error is null.
        archived: bool,
        /// Safe rejection explanation; null confirms acceptance.
        error: Option<String>,
    },
    /// This instruction was rejected. The turn may already have ended.
    SteerRejected {
        /// Target chat and turn.
        key: TurnKey,
        /// Identifier of the instruction that should remain queued.
        request: String,
        /// Explanation to show in the queue.
        message: String,
    },
    /// Result of forgetting a thread.
    Deletion {
        /// Conversation identifier.
        thread: String,
        /// True confirms absence, including an already-absent chat. False leaves
        /// deletion unconfirmed: removal may be partial, and an earlier lost
        /// acknowledgment remains unresolved. Retrying the same chat is safe.
        removed: bool,
    },
}

/// A single permission question within a tool invocation.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct ApprovalKey {
    /// One-based tool invocation within the turn.
    pub step: u32,
    /// One-based permission question within the invocation.
    pub request: u32,
}

/// A matching turn can continue delivering events on the new connection.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Resume {
    /// The matching turn id.
    pub id: String,
    /// An unanswered tool request. A decision never needs to be resent.
    pub approval: Option<ApprovalKey>,
    /// Confirmed scope for this live turn only. False after termination or cold
    /// restart; replaying a historical marker never reinstates permission.
    #[serde(rename = "approvalsForTurn")]
    pub approvals_for_turn: bool,
    /// Last admitted steering request at this snapshot. A late admission
    /// may still follow. Never resend on reconnect. Only Steered confirms use.
    pub steering: Option<String>,
    /// Number of recorded events, excluding `Preview` and `ToolProgress`.
    pub through: u32,
}

/// Public events for one turn. `Preview` and `ToolProgress` text are provisional.
#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TurnEvent {
    /// A generic invocation has begun and may request consent before effects.
    ToolStarted {
        /// Originating turn.
        id: String,
        /// One-based tool invocation.
        step: u32,
        /// Tool name from the offered catalog.
        name: String,
    },
    /// A plugin-described request for consent.
    Permission {
        /// Originating turn.
        id: String,
        /// One-based tool invocation.
        step: u32,
        /// One-based question within the invocation.
        request: u32,
        /// Plugin-defined action identifier.
        action: String,
        /// Plugin-defined effective target.
        target: String,
        /// Ordered display labels and values supplied by the plugin.
        details: Vec<(String, String)>,
        /// Whether interactive approval was deliberately disabled.
        automatic: bool,
    },
    /// A permission question was consumed exactly once.
    PermissionResolved {
        /// Originating turn.
        id: String,
        /// One-based tool invocation.
        step: u32,
        /// Matching permission question.
        request: u32,
        /// The decision delivered to the plugin.
        approved: bool,
    },
    /// Remaining approvals were allowed after the matching original decision
    /// was recorded and delivered. This marker is historical evidence, never
    /// authority to restore a grant after restart. Resume owns live recovery.
    ApprovalsForTurn {
        /// Originating turn.
        id: String,
        /// Tool invocation whose approval established the scope.
        step: u32,
        /// Matching permission question.
        request: u32,
    },
    /// Provisional public text emitted by the plugin, separate from its result.
    ToolProgress {
        /// Originating turn.
        id: String,
        /// One-based tool invocation.
        step: u32,
        /// Latest bounded progress update.
        text: String,
    },
    /// A rejected tool call that never reached approval.
    Blocked {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// One-based tool step within this turn.
        step: u32,
        /// Safe explanation for the user.
        reason: String,
    },
    /// The harness accepted the approval and is dispatching this call.
    /// The operation may still fail, and stopping may leave external effects.
    Started {
        /// Originating turn.
        id: String,
        /// One-based tool step of the accepted review.
        step: u32,
    },
    /// Terminal tool result, matched by turn and step.
    Output {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// One-based tool step within this turn.
        step: u32,
        /// Reported execution status.
        outcome: Outcome,
        /// Dispatch time excludes the approval wait. Absent on denial.
        #[serde(rename = "durationMs")]
        duration_ms: Option<u32>,
        /// Visible text.
        text: String,
    },
    /// The loop consumed an additional user instruction in this turn.
    Steered {
        /// Originating turn.
        id: String,
        /// Remove the queued copy once, only if both identifier and text match.
        request: String,
        /// User-visible instruction.
        text: String,
    },
    /// Final intermediate text that replaces the preceding previews.
    Update {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Visible text.
        text: String,
        /// Normalized token total supplied by Runvil for this inference.
        /// It may be reported or derived from incomplete provider metadata;
        /// this is not an aggregate across the turn.
        tokens: Option<u32>,
        /// Effective context capacity for this deployment.
        window: Option<u32>,
    },
    /// Append provisional public text to the current response.
    Preview {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Visible text.
        text: String,
    },
    /// Preserve the latest public preview when a turn fails or is stopped.
    /// This is display history only, never an authoritative response or model continuation.
    InterruptedAnswer {
        /// Originating turn.
        id: String,
        /// Public text received before failure, bounded to a 1 MiB UTF-8 prefix.
        text: String,
        /// Additional public text was received beyond the retained prefix.
        truncated: bool,
    },
    /// Commit the final answer.
    Answer(Reply),
    /// The operation ended with an error.
    Failed {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// User-facing diagnosis.
        message: String,
    },
    /// The turn ended after an explicit cancellation.
    Stopped {
        /// Identifier of the corresponding request or resource.
        id: String,
    },
}

/// Socket envelope. Inner turn IDs are local to their owning chat.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TurnNotification<'a> {
    /// Ordered activity from exactly one retained subscription.
    Turn {
        /// Identity captured when the subscription was admitted or recovered.
        key: &'a TurnKey,
        /// Existing per-turn activity; its id always matches `key.id`.
        event: &'a TurnEvent,
    },
}

impl TurnEvent {
    /// Whether this event ends the turn (Answer, Failed, or Stopped); no more events follow.
    #[must_use]
    pub fn is_terminal(&self) -> bool {
        match self {
            Self::Answer(_) | Self::Failed { .. } | Self::Stopped { .. } => true,
            Self::ToolStarted { .. }
            | Self::Permission { .. }
            | Self::PermissionResolved { .. }
            | Self::ApprovalsForTurn { .. }
            | Self::ToolProgress { .. }
            | Self::Blocked { .. }
            | Self::Started { .. }
            | Self::Output { .. }
            | Self::Steered { .. }
            | Self::Update { .. }
            | Self::InterruptedAnswer { .. }
            | Self::Preview { .. } => false,
        }
    }

    /// Whether this event is provisional (`Preview` or `ToolProgress`) and excluded from replay.
    #[must_use]
    pub fn is_provisional(&self) -> bool {
        match self {
            Self::Preview { .. } | Self::ToolProgress { .. } => true,
            Self::ToolStarted { .. }
            | Self::Permission { .. }
            | Self::PermissionResolved { .. }
            | Self::ApprovalsForTurn { .. }
            | Self::Blocked { .. }
            | Self::Started { .. }
            | Self::Output { .. }
            | Self::Steered { .. }
            | Self::Update { .. }
            | Self::InterruptedAnswer { .. }
            | Self::Answer(_)
            | Self::Failed { .. }
            | Self::Stopped { .. } => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fmt::Write as _;

    use ts_rs::TS as _;

    use super::*;

    fn contract_declarations() -> Vec<String> {
        let cfg = ts_rs::Config::default();
        vec![
            ReadRevision::decl(&cfg),
            ReadAttention::decl(&cfg),
            ReadState::decl(&cfg),
            ReadStatus::decl(&cfg),
            ReadSnapshot::decl(&cfg),
            ReadOperation::decl(&cfg),
            ReadUnavailable::decl(&cfg),
            ReadStateResult::decl(&cfg),
            TurnKey::decl(&cfg),
            Recovery::decl(&cfg),
            Hello::decl(&cfg),
            IncompleteReason::decl(&cfg),
            Reply::decl(&cfg),
            Decision::decl(&cfg),
            ApprovalKey::decl(&cfg),
            Outcome::decl(&cfg),
            Project::decl(&cfg),
            ProjectEntry::decl(&cfg),
            McpServer::decl(&cfg),
            Theme::decl(&cfg),
            SendKey::decl(&cfg),
            TaskbarAttention::decl(&cfg),
            Appearance::decl(&cfg),
            InstalledPlugin::decl(&cfg),
            PluginToolSummary::decl(&cfg),
            PluginPackSummary::decl(&cfg),
            PluginDetails::decl(&cfg),
            PluginDetailsError::decl(&cfg),
            PluginDetailsResult::decl(&cfg),
            Draft::decl(&cfg),
            ChatSettings::decl(&cfg),
            IdleDraft::decl(&cfg),
            SubmissionState::decl(&cfg),
            SubmissionRecovery::decl(&cfg),
            SavedQueuedText::decl(&cfg),
            SavedQueue::decl(&cfg),
            Drafts::decl(&cfg),
            Attachment::decl(&cfg),
            Instructions::decl(&cfg),
            TurnInput::decl(&cfg),
            QueuedText::decl(&cfg),
            PendingMessages::decl(&cfg),
            RestoredTurn::decl(&cfg),
            HistoricalTurn::decl(&cfg),
            Command::decl(&cfg),
            Resume::decl(&cfg),
            PreviewContent::decl(&cfg),
            ServerEvent::decl(&cfg),
            TurnEvent::decl(&cfg),
            TurnNotification::decl(&cfg),
        ]
    }

    #[test]
    fn frontend_contract_is_current() {
        let mut source = String::from("// Generated from assistant-protocol/src/lib.rs.\n");
        for declaration in contract_declarations() {
            source.push_str("export ");
            for line in declaration.lines() {
                source.push_str(line.trim_end());
                source.push('\n');
            }
        }
        source.push_str("export type Event = ServerEvent | TurnNotification;\n");
        writeln!(
            source,
            "export const MAX_RECOVERED_CHATS = {MAX_RECOVERED_CHATS};"
        )
        .unwrap();
        writeln!(source, "export const MAX_COMMAND = {MAX_COMMAND};").unwrap();
        writeln!(
            source,
            "export const MAX_TOOL_CALLS = {};",
            assistant_input::Question::MAX_TOOL_CALLS
        )
        .unwrap();
        writeln!(source, "export const MAX_IDLE_DRAFTS = {MAX_IDLE_DRAFTS};").unwrap();
        writeln!(
            source,
            "export const MAX_CHAT_INSTRUCTIONS_BYTES = {};",
            assistant_input::MAX_TEXT_BYTES
        )
        .unwrap();
        writeln!(
            source,
            "export const MAX_SAVED_QUEUES = {MAX_SAVED_QUEUES};"
        )
        .unwrap();
        writeln!(
            source,
            "export const MAX_SAVED_QUEUED_MESSAGES = {MAX_SAVED_QUEUED_MESSAGES};"
        )
        .unwrap();
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/src/protocol.ts");
        if std::env::var_os("UPDATE_ASSISTANT_TYPES").is_some() {
            std::fs::write(path, &source).unwrap();
        }
        assert_eq!(
            std::fs::read_to_string(path)
                .unwrap_or_default()
                .replace("\r\n", "\n"),
            source,
            "set UPDATE_ASSISTANT_TYPES=1 and rerun this test to regenerate"
        );
    }

    fn assert_classification(event: &TurnEvent, terminal: bool, provisional: bool) {
        assert!(
            !(event.is_terminal() && event.is_provisional()),
            "terminal and provisional must be mutually exclusive"
        );
        assert_eq!(event.is_terminal(), terminal);
        assert_eq!(event.is_provisional(), provisional);
    }

    fn non_terminal_committed_events() -> [TurnEvent; 10] {
        let s = String::new;
        [
            TurnEvent::InterruptedAnswer {
                id: s(),
                text: s(),
                truncated: false,
            },
            TurnEvent::ToolStarted {
                id: s(),
                step: 1,
                name: s(),
            },
            TurnEvent::Permission {
                id: s(),
                step: 1,
                request: 1,
                action: s(),
                target: s(),
                details: Vec::new(),
                automatic: false,
            },
            TurnEvent::PermissionResolved {
                id: s(),
                step: 1,
                request: 1,
                approved: true,
            },
            TurnEvent::Blocked {
                id: s(),
                step: 1,
                reason: s(),
            },
            TurnEvent::ApprovalsForTurn {
                id: s(),
                step: 1,
                request: 1,
            },
            TurnEvent::Started { id: s(), step: 1 },
            TurnEvent::Output {
                id: s(),
                step: 1,
                outcome: Outcome::Completed,
                duration_ms: None,
                text: s(),
            },
            TurnEvent::Steered {
                id: s(),
                request: s(),
                text: s(),
            },
            TurnEvent::Update {
                id: s(),
                text: s(),
                tokens: None,
                window: None,
            },
        ]
    }

    #[test]
    fn turn_event_classification_covers_every_variant() {
        let s = String::new;
        for event in non_terminal_committed_events() {
            assert_classification(&event, false, false);
        }
        for event in [
            TurnEvent::Preview { id: s(), text: s() },
            TurnEvent::ToolProgress {
                id: s(),
                step: 1,
                text: s(),
            },
        ] {
            assert_classification(&event, false, true);
        }
        for event in [
            TurnEvent::Answer(Reply {
                id: s(),
                text: s(),
                partial: false,
                incomplete_reason: None,
                elapsed_ms: 0,
                tokens: None,
                window: None,
            }),
            TurnEvent::Failed {
                id: s(),
                message: s(),
            },
            TurnEvent::Stopped { id: s() },
        ] {
            assert_classification(&event, true, false);
        }
    }
}
