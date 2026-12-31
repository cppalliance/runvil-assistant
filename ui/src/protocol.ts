// Generated from assistant-protocol/src/lib.rs.
export type ReadRevision = {
/**
 * Latest committed terminal turn, or none before any terminal.
 */
terminal: string | null,
/**
 * Opaque edit identity; pass back unchanged.
 */
edit: string, };
export type ReadAttention = "read" | "result" | "reminder";
export type ReadState = {
/**
 * Exact conversation identity.
 */
thread: string,
/**
 * Revision for the next deliberate operation.
 */
revision: ReadRevision,
/**
 * Current attention policy.
 */
attention: ReadAttention, };
export type ReadStatus = { "kind": "available",
/**
 * Exact conversation identity.
 */
thread: string,
/**
 * Revision for the next deliberate operation.
 */
revision: ReadRevision,
/**
 * Current attention policy.
 */
attention: ReadAttention, } | { "kind": "unavailable",
/**
 * Exact conversation identity.
 */
thread: string, };
export type ReadSnapshot = {
/**
 * Current eligible chats, including explicit unavailable entries.
 */
states: Array<ReadStatus>, };
export type ReadOperation = "read" | "unread";
export type ReadUnavailable = "missing" | "history" | "storage" | "busy";
export type ReadStateResult = { "kind": "saved",
/**
 * Feedback snapshot after saving; may be stale. The state stream owns rendering.
 */
state: ReadState, } | { "kind": "changed",
/**
 * Current projection; require a fresh gesture.
 */
state: ReadState, } | { "kind": "unavailable",
/**
 * Safe diagnosis.
 */
reason: ReadUnavailable, };
export type TurnKey = {
/**
 * Conversation selected at submission.
 */
thread: string,
/**
 * Unique request id within that thread.
 */
id: string, };
export type Recovery = {
/**
 * Exact chat and turn identity.
 */
key: TurnKey,
/**
 * Number of recorded events applied, excluding `Preview` and `ToolProgress`.
 */
seen: number,
/**
 * Include submitted input when rebuilding an empty transcript (`seen == 0`).
 */
restore: boolean, };
export type Hello = {
/**
 * Per-launch credential, never placed in a URL.
 */
token: string,
/**
 * Load the durable transcript before resuming live turns.
 */
history: boolean,
/**
 * Latest turn in each chat to rejoin after a lost connection.
 */
recover: Array<Recovery>, };
export type IncompleteReason = "tokenLimit" | "contentFilter";
export type Reply = {
/**
 * Originating turn.
 */
id: string,
/**
 * Final public answer, replacing streamed previews.
 */
text: string,
/**
 * Whether generation stopped before a normal end.
 */
partial: boolean,
/**
 * Recognized provider reason, present only for an incomplete answer.
 * None means no recognized reason was recorded, including older replies.
 * `partial` remains the authority for finality and queue behavior.
 */
incompleteReason: IncompleteReason | null,
/**
 * Time from turn start to completion, including waits for approval.
 */
elapsedMs: number,
/**
 * Normalized token total supplied by Runvil for the last inference.
 * It may be reported or derived from incomplete provider metadata;
 * this is not an aggregate across the turn.
 */
tokens: number | null,
/**
 * Effective context capacity for this deployment.
 */
window: number | null, };
export type Decision = "deny" | "once" | "turn" | "disableApprovals";
export type ApprovalKey = {
/**
 * One-based tool invocation within the turn.
 */
step: number,
/**
 * One-based permission question within the invocation.
 */
request: number, };
export type Outcome = "completed" | "failed" | "declined";
export type Project = {
/**
 * Opaque registration id.
 */
id: string,
/**
 * Display label approved for use in permission dialogs.
 */
name: string, };
export type ProjectEntry = {
/**
 * Single path component, relative to the requested folder.
 */
name: string,
/**
 * Whether the entry can be expanded.
 */
directory: boolean, };
export type McpServer = {
/**
 * User-configured name.
 */
name: string,
/**
 * Runvil could not resolve the local configuration for this server.
 */
configurationError: boolean, };
export type Theme = "light" | "dark" | "system";
export type SendKey = "enter" | "ctrlEnter";
export type TaskbarAttention = "all" | "approvals" | "off";
export type Appearance = {
/**
 * Preferred color scheme.
 */
theme: Theme,
/**
 * Gesture for sending a message while no turn is running.
 */
sendKey: SendKey,
/**
 * Taskbar signals; older profiles retain approvals and completions.
 */
taskbarAttention: TaskbarAttention,
/**
 * Collapse the pinned chats.
 */
hidePinned: boolean,
/**
 * Collapse project folders.
 */
hideProjects: boolean,
/**
 * Project identifiers in sidebar order.
 */
pinnedProjects: Array<string>, };
export type InstalledPlugin = {
/**
 * Exact identity used in plugin selection.
 */
name: string,
/**
 * Version reported by the installed plugin.
 */
version: string, };
export type PluginToolSummary = {
/**
 * Exact local tool name in this pack.
 */
name: string,
/**
 * Optional display title supplied by the plugin.
 */
title: string | null,
/**
 * Installed tool description, without schema or runtime resources.
 */
description: string, };
export type PluginPackSummary = {
/**
 * Fully qualified accepted pack name.
 */
name: string,
/**
 * Installed pack description.
 */
description: string,
/**
 * Static catalog only; no remote discovery or model rendering.
 */
tools: Array<PluginToolSummary>, };
export type PluginDetails = {
/**
 * Exact identity from the installed plugin list.
 */
name: string,
/**
 * Version supplied by the same installation.
 */
version: string,
/**
 * Accepted packs owned by this exact installed plugin.
 */
packs: Array<PluginPackSummary>, };
export type PluginDetailsError = "notFound" | "unavailable" | "tooLarge";
export type PluginDetailsResult = { "kind": "ready",
/**
 * The exact inspected plugin, including its identity.
 */
plugin: PluginDetails, } | { "kind": "failed",
/**
 * Typed reason suitable for local UI wording.
 */
error: PluginDetailsError, };
export type Draft = {
/**
 * Chat identity.
 */
id: string,
/**
 * Unsent prompt.
 */
text: string,
/**
 * Selected Runvil model.
 */
model: string,
/**
 * Optional name assigned by the user.
 */
title: string | null,
/**
 * Requested reasoning level.
 */
effort: string | null,
/**
 * Generated-token limit for each model request; None uses model defaults.
 */
maxTokens: number | null,
/**
 * Tool invocations allowed across one turn; None uses the application default.
 */
maxToolCalls: number | null,
/**
 * Current chat guidance, including an instruction-only unsent draft.
 * None clears the preference; accepted text is preserved exactly.
 */
chatInstructions: string | null,
/**
 * Exact installed plugin names. None enables all; an empty list enables none.
 */
plugins: Array<string> | null,
/**
 * Registered project identifier, if any.
 */
project: string | null,
/**
 * Whether to show the draft in the pinned list.
 */
pinned: boolean, };
export type ChatSettings = {
/**
 * Exact chat identity.
 */
id: string,
/**
 * User-assigned title; None derives the label from the first prompt.
 */
title: string | null,
/**
 * Whether the chat belongs in the pinned list when visible.
 */
pinned: boolean,
/**
 * Current guidance for future turns, independent of historical captures.
 * An absent setting means no guidance, never the last submitted value.
 */
chatInstructions: string | null, };
export type IdleDraft = {
/**
 * Exact existing conversation identity; this record cannot create history.
 */
thread: string,
/**
 * Identity reserved by the client for its next explicit submission.
 */
submission: string,
/**
 * User-authored text only, excluding attachments, quotes and queue entries.
 */
text: string, };
export type SubmissionState = "unused" | "used" | "unavailable";
export type SubmissionRecovery = {
/**
 * Exact conversation identity.
 */
thread: string,
/**
 * Exact saved submission identity.
 */
submission: string,
/**
 * Receipt observation; used text stays available until input is visible.
 */
state: SubmissionState, };
export type SavedQueuedText = {
/**
 * Exact row identity, text and captured plugin selection.
 */
message: QueuedText,
/**
 * Held after a send attempt, uncertain receipt or conflicting live snapshot.
 * This does not establish sending, admission or execution. Only history
 * evidence or explicit user action can settle this reference.
 */
reference: boolean, };
export type SavedQueue = {
/**
 * Exact conversation identity.
 */
thread: string,
/**
 * Waiting rows and unresolved references, bounded separately from live work.
 */
rows: Array<SavedQueuedText>, };
export type Drafts = {
/**
 * Unsent chats in display order.
 */
items: Array<Draft>,
/**
 * Complete cosmetic settings for chats with submitted turns, including
 * entries whose history has not arrived yet. Default settings may be omitted.
 */
chatSettings: Array<ChatSettings>,
/**
 * Complete idle follow-up text snapshot, including entries awaiting history.
 */
idleDrafts: Array<IdleDraft>,
/**
 * Complete plain queue snapshot, retaining unseen and uncertain records.
 */
queuedDrafts: Array<SavedQueue>,
/**
 * Index of the selected draft.
 */
selected: number | null,
/**
 * Persistent window preferences.
 */
appearance: Appearance, };
export type Attachment = { "kind": "text",
/**
 * Display name.
 */
name: string,
/**
 * Visible text.
 */
text: string, } | { "kind": "toolFile",
/**
 * Display name.
 */
name: string,
/**
 * Visible text.
 */
text: string, } | { "kind": "image",
/**
 * Image data URL.
 */
data: string, };
export type Instructions = {
/**
 * Virtual project path shown to the user.
 */
path: string,
/**
 * Exact reviewed text. The server never reopens the path on submission.
 */
text: string, };
export type TurnInput = {
/**
 * Conversation identifier.
 */
thread: string,
/**
 * Project scope for this operation.
 */
project: string | null,
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Runvil model selector.
 */
model: string,
/**
 * Requested reasoning level.
 */
effort: string | null,
/**
 * Frozen per-request generation limit, including reasoning where counted.
 * None uses model defaults; this is not a whole-turn or spending limit.
 */
maxTokens: number | null,
/**
 * Frozen Assistant-handled tool invocation budget across this turn,
 * including steering. None uses the application default. Server admission
 * rejects overrides above the application maximum before reserving this ID.
 */
maxToolCalls: number | null,
/**
 * Exact installed plugin names. None enables all; an empty list enables none.
 */
plugins: Array<string> | null,
/**
 * Enabled Runvil MCP server chosen explicitly for this turn.
 */
mcp: string | null,
/**
 * Explicit context for this turn only.
 */
instructions: Instructions | null,
/**
 * Exact chat guidance captured when this turn starts. Immutable across tools
 * and steering; retained for read-only history even after a failure. None
 * means no guidance. This does not save or restore the current preference.
 */
chatInstructions: string | null,
/**
 * User message.
 */
prompt: string,
/**
 * Quoted excerpts.
 */
quotes: Array<string>,
/**
 * Explicit input copies.
 */
files: Array<Attachment>, };
export type QueuedText = {
/**
 * Stable row identity, also used as the steering request identifier.
 */
id: string,
/**
 * Committed message without attachments or quoted passages.
 */
text: string,
/**
 * Selection captured when this message was queued, not when it starts.
 */
plugins: Array<string> | null, };
export type PendingMessages = {
/**
 * Unsent composer text.
 */
text: string,
/**
 * Remaining plain-text messages in display order.
 */
queue: Array<QueuedText>, };
export type RestoredTurn = {
/**
 * Original settings and user input, without provider credentials.
 */
input: TurnInput,
/**
 * Unsent composer text held in memory for this turn only.
 */
followUp: string,
/**
 * Restore these messages in order and pause before replaying events.
 */
queue: Array<QueuedText>,
/**
 * Admitted row to reconcile with Steered during turn replay.
 */
steering: string | null,
/**
 * Time since turn start, frozen when the turn ends.
 */
elapsedMs: number, };
export type HistoricalTurn = {
/**
 * Original displayable input. Project instructions are omitted; captured
 * chat guidance remains available for read-only inspection.
 */
input: TurnInput,
/**
 * Ordered committed public events.
 */
events: Array<TurnEvent>,
/**
 * Recorded elapsed time, zero if interrupted before timing was recorded.
 */
elapsedMs: number, };
export type Command = { "kind": "setReadState",
/**
 * Fresh request identity for feedback only.
 */
request: string,
/**
 * Exact conversation identity.
 */
thread: string,
/**
 * Observed state; never substitute a refreshed revision on retry.
 */
expected: ReadRevision,
/**
 * Desired operation.
 */
operation: ReadOperation, } | { "kind": "inspectPlugin",
/**
 * Fresh UUID for this attempt; also used to cancel and correlate the result.
 */
id: string,
/**
 * Exact identity from Ready.plugins.
 */
name: string, } | { "kind": "cancelPluginInspection",
/**
 * Only this request may be canceled; a later request is unaffected.
 */
id: string, } | { "kind": "inspect",
/**
 * Runvil model selector.
 */
model: string, } | { "kind": "listMcpServers",
/**
 * Identifier of the open picker.
 */
id: string, } | { "kind": "browse",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Configured provider.
 */
provider: string, } | { "kind": "cancelBrowse" } | { "kind": "findFiles",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Project scope for this operation.
 */
project: string,
/**
 * Search string.
 */
query: string, } | { "kind": "cancelFindFiles" } | { "kind": "listFolder",
/**
 * Request identifier.
 */
id: string,
/**
 * Registered project.
 */
project: string,
/**
 * Virtual folder under /project.
 */
path: string, } | { "kind": "previewFile",
/**
 * Request identifier.
 */
id: string,
/**
 * Registered project.
 */
project: string,
/**
 * Virtual file under /project.
 */
path: string, } | { "kind": "cancelFiles" } | { "kind": "addProject" } | { "kind": "renameProject",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Display name.
 */
name: string, } | { "kind": "removeProject",
/**
 * Identifier of the corresponding request or resource.
 */
id: string, } | { "kind": "remember",
/**
 * Saved editor state.
 */
drafts: Drafts, } | { "kind": "delete",
/**
 * Stable ID shared by the draft and its conversation.
 */
thread: string, } | { "kind": "setArchive",
/**
 * Exact conversation identity from history.
 */
thread: string,
/**
 * Desired membership in the archived chat list.
 */
archived: boolean, } | { "kind": "enableApprovals" } | { "kind": "ask" } & TurnInput | { "kind": "askQueued",
/**
 * The only message to submit.
 */
input: TurnInput,
/**
 * In-memory recovery state, excluded from model input and history.
 */
remaining: PendingMessages, } | { "kind": "rememberFollowUp",
/**
 * Active thread and turn that own this draft.
 */
key: TurnKey,
/**
 * Up to 64 KiB of UTF-8 text. Empty clears the draft.
 */
text: string,
/**
 * Replace up to eight plain-text rows. Null keeps the previous queue.
 */
queue: Array<QueuedText> | null, } | { "kind": "decide",
/**
 * Expected conversation and turn.
 */
key: TurnKey,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Permission question within this invocation.
 */
request: number,
/**
 * User choice for this operation.
 */
decision: Decision, } | { "kind": "steer",
/**
 * Expected conversation and turn.
 */
key: TurnKey,
/**
 * Unique identifier of this instruction within the turn.
 */
request: string,
/**
 * New user instruction to apply before the next model request.
 */
text: string, } | { "kind": "stop",
/**
 * Expected conversation and turn.
 */
key: TurnKey, };
export type Resume = {
/**
 * The matching turn id.
 */
id: string,
/**
 * An unanswered tool request. A decision never needs to be resent.
 */
approval: ApprovalKey | null,
/**
 * Confirmed scope for this live turn only. False after termination or cold
 * restart; replaying a historical marker never reinstates permission.
 */
approvalsForTurn: boolean,
/**
 * Last admitted steering request at this snapshot. A late admission
 * may still follow. Never resend on reconnect. Only Steered confirms use.
 */
steering: string | null,
/**
 * Number of recorded events, excluding `Preview` and `ToolProgress`.
 */
through: number, };
export type PreviewContent = { "kind": "text",
/**
 * Complete text up to 1 MiB.
 */
text: string, } | { "kind": "image",
/**
 * Data URL containing the original bytes, limited to 4 MiB before encoding.
 */
data: string, };
export type ServerEvent = { "kind": "readStates",
/**
 * Confirmed states, including unjoined chats.
 */
snapshot: ReadSnapshot, } | { "kind": "readStateResult",
/**
 * Matching request identity.
 */
request: string,
/**
 * Exact conversation identity.
 */
thread: string,
/**
 * Typed save outcome.
 */
result: ReadStateResult, } | { "kind": "pluginDetails",
/**
 * UUID supplied by the requester.
 */
id: string,
/**
 * Exact requested plugin identity, including on failure.
 */
name: string,
/**
 * Complete bounded metadata or a typed failure.
 */
result: PluginDetailsResult, } | { "kind": "history",
/**
 * Durable input and public facts.
 */
turn: HistoricalTurn, } | { "kind": "historyComplete" } | { "kind": "historyError",
/**
 * Safe diagnosis without private data.
 */
message: string, } | { "kind": "folder",
/**
 * Request identifier.
 */
id: string,
/**
 * Direct children in display order, or null on failure.
 */
entries: Array<ProjectEntry> | null,
/**
 * Safe display message on failure.
 */
error: string | null, } | { "kind": "filePreview",
/**
 * Request identifier.
 */
id: string,
/**
 * Complete text or image content, or null on failure.
 */
content: PreviewContent | null,
/**
 * Safe display message on failure.
 */
error: string | null, } | { "kind": "fileMatches",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Matching paths, or null on failure.
 */
paths: Array<string> | null, } | { "kind": "mcpServers",
/**
 * Picker request identifier.
 */
id: string,
/**
 * Enabled servers, or null when settings are unavailable.
 */
servers: Array<McpServer> | null, } | { "kind": "levels",
/**
 * Runvil model selector.
 */
model: string,
/**
 * Supported reasoning levels.
 */
levels: Array<string>, } | { "kind": "projectPicked",
/**
 * Newly registered project, or null when the dialog was canceled or registration failed.
 */
project: Project | null,
/**
 * True when registration failed; false with a null project means the user canceled.
 */
failed: boolean, } | { "kind": "projectRenamed",
/**
 * Updated project handle, or null when the project was busy or the new name was rejected.
 */
project: Project | null, } | { "kind": "projectRemoved",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * True confirms in-memory removal. Persistence failures are reported
 * separately. False does not resolve a previous unacknowledged attempt.
 */
removed: boolean, } | { "kind": "ready",
/**
 * Confirmed read states before history rendering.
 */
readStates: ReadSnapshot,
/**
 * Running turns discovered during a full transcript load.
 */
active: Array<TurnKey>,
/**
 * Archived conversation identities, applied before rendering history.
 */
archivedThreads: Array<string>,
/**
 * Observations for the exact idle drafts in this frame's saved snapshot.
 * Restore only after history and active-turn recovery have settled.
 */
idleDraftRecovery: Array<SubmissionRecovery>,
/**
 * Receipt observations for exact saved queue row identities.
 */
queuedDraftRecovery: Array<SubmissionRecovery>,
/**
 * Whether interactive approval is disabled for this process.
 */
approvalsDisabled: boolean,
/**
 * Registered workspace labels.
 */
projects: Array<Project>,
/**
 * Saved editor state.
 */
drafts: Drafts | null,
/**
 * Whether the latest save failed.
 */
unsaved: boolean,
/**
 * Actual installed plugin identities, without connecting MCP servers.
 */
plugins: Array<InstalledPlugin>,
/**
 * Configured Runvil providers.
 */
providers: Array<string>,
/**
 * Saved Runvil role names mapped to their configured model selectors.
 */
models: { [key in string]?: string }, } | { "kind": "resumed",
/**
 * Requested chat and turn identity.
 */
key: TurnKey,
/**
 * Matching turn available for continued delivery.
 */
resume: Resume | null,
/**
 * Submitted input when resume is present and the caller requested restore with seen == 0.
 */
restore: RestoredTurn | null, } | { "kind": "approvalMode",
/**
 * All pending and future requests are automatically approved.
 */
disabled: boolean, } | { "kind": "enableApprovalsResult",
/**
 * Safe rejection explanation; null confirms the operation succeeded.
 * Rejection leaves mode and work unchanged; retry after chats are idle.
 */
error: string | null, } | { "kind": "catalog",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Discovered model selectors mapped to context window tokens (null when unknown), or null on lookup failure.
 */
models: { [key in string]?: number | null } | null, } | { "kind": "storage",
/**
 * Whether the latest save failed.
 */
unsaved: boolean, } | { "kind": "archiveResult",
/**
 * Exact conversation identity from the request.
 */
thread: string,
/**
 * Requested state, confirmed only when error is null.
 */
archived: boolean,
/**
 * Safe rejection explanation; null confirms acceptance.
 */
error: string | null, } | { "kind": "steerRejected",
/**
 * Target chat and turn.
 */
key: TurnKey,
/**
 * Identifier of the instruction that should remain queued.
 */
request: string,
/**
 * Explanation to show in the queue.
 */
message: string, } | { "kind": "deletion",
/**
 * Conversation identifier.
 */
thread: string,
/**
 * True confirms absence, including an already-absent chat. False leaves
 * deletion unconfirmed: removal may be partial, and an earlier lost
 * acknowledgment remains unresolved. Retrying the same chat is safe.
 */
removed: boolean, };
export type TurnEvent = { "kind": "toolStarted",
/**
 * Originating turn.
 */
id: string,
/**
 * One-based tool invocation.
 */
step: number,
/**
 * Tool name from the offered catalog.
 */
name: string, } | { "kind": "permission",
/**
 * Originating turn.
 */
id: string,
/**
 * One-based tool invocation.
 */
step: number,
/**
 * One-based question within the invocation.
 */
request: number,
/**
 * Plugin-defined action identifier.
 */
action: string,
/**
 * Plugin-defined effective target.
 */
target: string,
/**
 * Ordered display labels and values supplied by the plugin.
 */
details: Array<[string, string]>,
/**
 * Whether interactive approval was deliberately disabled.
 */
automatic: boolean, } | { "kind": "permissionResolved",
/**
 * Originating turn.
 */
id: string,
/**
 * One-based tool invocation.
 */
step: number,
/**
 * Matching permission question.
 */
request: number,
/**
 * The decision delivered to the plugin.
 */
approved: boolean, } | { "kind": "approvalsForTurn",
/**
 * Originating turn.
 */
id: string,
/**
 * Tool invocation whose approval established the scope.
 */
step: number,
/**
 * Matching permission question.
 */
request: number, } | { "kind": "toolProgress",
/**
 * Originating turn.
 */
id: string,
/**
 * One-based tool invocation.
 */
step: number,
/**
 * Latest bounded progress update.
 */
text: string, } | { "kind": "blocked",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Safe explanation for the user.
 */
reason: string, } | { "kind": "started",
/**
 * Originating turn.
 */
id: string,
/**
 * One-based tool step of the accepted review.
 */
step: number, } | { "kind": "output",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Reported execution status.
 */
outcome: Outcome,
/**
 * Dispatch time excludes the approval wait. Absent on denial.
 */
durationMs: number | null,
/**
 * Visible text.
 */
text: string, } | { "kind": "steered",
/**
 * Originating turn.
 */
id: string,
/**
 * Remove the queued copy once, only if both identifier and text match.
 */
request: string,
/**
 * User-visible instruction.
 */
text: string, } | { "kind": "update",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Visible text.
 */
text: string,
/**
 * Normalized token total supplied by Runvil for this inference.
 * It may be reported or derived from incomplete provider metadata;
 * this is not an aggregate across the turn.
 */
tokens: number | null,
/**
 * Effective context capacity for this deployment.
 */
window: number | null, } | { "kind": "preview",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Visible text.
 */
text: string, } | { "kind": "interruptedAnswer",
/**
 * Originating turn.
 */
id: string,
/**
 * Public text received before failure, bounded to a 1 MiB UTF-8 prefix.
 */
text: string,
/**
 * Additional public text was received beyond the retained prefix.
 */
truncated: boolean, } | { "kind": "answer" } & Reply | { "kind": "failed",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * User-facing diagnosis.
 */
message: string, } | { "kind": "stopped",
/**
 * Identifier of the corresponding request or resource.
 */
id: string, };
export type TurnNotification = { "kind": "turn",
/**
 * Identity captured when the subscription was admitted or recovered.
 */
key: TurnKey,
/**
 * Existing per-turn activity; its id always matches `key.id`.
 */
event: TurnEvent, };
export type Event = ServerEvent | TurnNotification;
export const MAX_RECOVERED_CHATS = 64;
export const MAX_COMMAND = 13631488;
export const MAX_TOOL_CALLS = 64;
export const MAX_IDLE_DRAFTS = 64;
export const MAX_CHAT_INSTRUCTIONS_BYTES = 65536;
export const MAX_SAVED_QUEUES = 64;
export const MAX_SAVED_QUEUED_MESSAGES = 16;
