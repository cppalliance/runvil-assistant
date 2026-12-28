//! The wire contract for the embedded chat client.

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
    /// Time from turn start to completion, including waits for approval.
    #[serde(rename = "elapsedMs")]
    pub elapsed_ms: u32,
    /// Last inference usage, when the provider reports it.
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
    /// Chat identity. Old saved drafts are assigned one at load.
    #[serde(default)]
    pub id: String,
    /// Unsent prompt.
    pub text: String,
    /// Selected Runvil model.
    pub model: String,
    /// Optional name assigned by the user.
    pub title: Option<String>,
    /// Requested reasoning level.
    pub effort: Option<String>,
    /// Exact installed plugin names. None enables all; an empty list enables none.
    #[serde(default)]
    pub plugins: Option<Vec<String>>,
    /// Registered project identifier, if any.
    pub project: Option<String>,
    #[serde(default)]
    /// Whether to show the draft in the pinned list.
    pub pinned: bool,
}

/// Preferred color scheme; System follows the operating system.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    /// Always use the light scheme.
    Light,
    /// Always use the dark scheme.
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

/// Window preferences saved alongside drafts.
#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Appearance {
    /// Legacy color scheme, used when theme is absent.
    pub light: bool,
    /// Explicit scheme preference; None preserves legacy light/dark behavior.
    pub theme: Option<Theme>,
    /// Gesture for sending a message while no turn is running.
    pub send_key: SendKey,
    /// Collapse the pinned chats.
    pub hide_pinned: bool,
    /// Collapse project folders.
    pub hide_projects: bool,
    /// Project identifiers in sidebar order.
    pub pinned_projects: Vec<String>,
}

/// The saved workspace summary, excluding attachment contents.
#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Drafts {
    /// Unsent chats in display order.
    pub items: Vec<Draft>,
    /// Index of the selected draft.
    pub selected: Option<u32>,
    #[serde(default)]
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
    /// Exact installed plugin names. None enables all; an empty list enables none.
    #[serde(default)]
    pub plugins: Option<Vec<String>>,
    /// Enabled Runvil MCP server chosen explicitly for this turn.
    pub mcp: Option<String>,
    /// Explicit context for this turn only.
    pub instructions: Option<Instructions>,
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
    #[serde(default)]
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
    /// Original displayable input. Transient instructions are omitted.
    pub input: TurnInput,
    /// Ordered committed public events.
    pub events: Vec<TurnEvent>,
    /// Recorded elapsed time, zero if interrupted before timing was recorded.
    pub elapsed_ms: u32,
}

/// Requests from the UI after the authenticated handshake.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Command {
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
    /// Read the text of one explicitly opened file into the panel.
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
    /// Ask the user to choose a folder.
    AddProject,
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
    /// Approve this and all subsequent requests until the application restarts.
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
    /// Result of the native directory picker.
    ProjectPicked {
        /// Project scope for this operation.
        project: Option<Project>,
        /// Whether registration failed.
        failed: bool,
    },
    /// Result of changing a display label.
    ProjectRenamed {
        /// Project scope for this operation.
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
        /// Running turns discovered during a full transcript load.
        active: Vec<TurnKey>,
        /// Whether interactive approval is disabled until process restart.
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
        /// Model settings reported for this request.
        models: std::collections::BTreeMap<String, String>,
    },
    /// Recovery result for one requested key, before any of its replay events.
    /// A null resume explicitly means unavailable; other chats remain usable.
    Resumed {
        /// Requested chat and turn identity.
        key: TurnKey,
        /// Matching turn available for continued delivery.
        resume: Option<Resume>,
        /// Submitted input only when explicitly requested with `seen == 0`.
        restore: Option<Box<RestoredTurn>>,
    },
    /// Process-local interactive approval mode changed.
    ApprovalMode {
        /// All pending and future requests are automatically approved.
        disabled: bool,
    },
    /// Provider model list or a failed lookup.
    Catalog {
        /// Identifier of the corresponding request or resource.
        id: String,
        /// Model settings reported for this request.
        models: Option<std::collections::BTreeMap<String, Option<u32>>>,
    },
    /// An update about the last draft save.
    Storage {
        /// Whether the latest save failed.
        unsaved: bool,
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
        /// Whether the resource is now absent.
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
        /// Exit code when available.
        exit: Option<i32>,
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
        /// Total tokens for this request only, if reported.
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
    /// No more events will follow this outcome.
    #[must_use]
    pub fn is_terminal(&self) -> bool {
        matches!(
            self,
            Self::Answer(_) | Self::Failed { .. } | Self::Stopped { .. }
        )
    }
}

#[cfg(test)]
mod tests {
    use std::fmt::Write as _;

    use ts_rs::TS as _;

    use super::*;

    #[test]
    fn frontend_contract_is_current() {
        let mut source = String::from("// Generated from assistant-protocol/src/lib.rs.\n");
        for declaration in [
            TurnKey::decl(),
            Recovery::decl(),
            Hello::decl(),
            Reply::decl(),
            Decision::decl(),
            ApprovalKey::decl(),
            Outcome::decl(),
            Project::decl(),
            ProjectEntry::decl(),
            McpServer::decl(),
            Theme::decl(),
            SendKey::decl(),
            Appearance::decl(),
            InstalledPlugin::decl(),
            PluginToolSummary::decl(),
            PluginPackSummary::decl(),
            PluginDetails::decl(),
            PluginDetailsError::decl(),
            PluginDetailsResult::decl(),
            Draft::decl(),
            Drafts::decl(),
            Attachment::decl(),
            Instructions::decl(),
            TurnInput::decl(),
            QueuedText::decl(),
            PendingMessages::decl(),
            RestoredTurn::decl(),
            HistoricalTurn::decl(),
            Command::decl(),
            Resume::decl(),
            PreviewContent::decl(),
            ServerEvent::decl(),
            TurnEvent::decl(),
            TurnNotification::decl(),
        ] {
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
}
