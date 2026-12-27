// Generated from assistant-protocol/src/lib.rs.
export type TurnKey = {
/**
 * Conversation selected at submission.
 */
thread: string,
/**
 * Unique request id within that thread.
 */
id: string, };
export type Hello = {
/**
 * Per-launch credential, never placed in a URL.
 */
token: string,
/**
 * Previously active turn, if the window lost its connection.
 */
recover: TurnKey | null,
/**
 * Number of non-preview turn events already applied by this window.
 */
seen: number,
/**
 * Request the submitted input when rejoining from an empty transcript.
 */
restore: boolean, };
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
 * Time from turn start to completion, including waits for approval.
 */
elapsedMs: number,
/**
 * Last inference usage, when the provider reports it.
 */
tokens: number | null,
/**
 * Effective context capacity for this deployment.
 */
window: number | null, };
export type Decision = "deny" | "once" | "commandsThisTurn" | "readFileThisTurn";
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
export type Appearance = {
/**
 * Use the light color scheme.
 */
light: boolean,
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
export type Draft = {
/**
 * Chat identity. Old saved drafts are assigned one at load.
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
 * Registered project identifier, if any.
 */
project: string | null,
/**
 * Whether to show the draft in the pinned list.
 */
pinned: boolean, };
export type Drafts = {
/**
 * Unsent chats in display order.
 */
items: Array<Draft>,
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
 * Enabled Runvil MCP server chosen explicitly for this turn.
 */
mcp: string | null,
/**
 * Explicit context for this turn only.
 */
instructions: Instructions | null,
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
text: string, };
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
export type Command = { "kind": "inspect",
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
thread: string, } | { "kind": "ask" } & TurnInput | { "kind": "askQueued",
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
approval: number | null,
/**
 * Last admitted steering request at this snapshot. A late admission
 * may still follow. Never resend on reconnect. Only Steered confirms use.
 */
steering: string | null,
/**
 * Number of non-preview events already recorded at this approval snapshot.
 */
through: number, };
export type ServerEvent = { "kind": "folder",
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
 * Unmodified source, or null on failure.
 */
text: string | null,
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
 * Project scope for this operation.
 */
project: Project | null,
/**
 * Whether registration failed.
 */
failed: boolean, } | { "kind": "projectRenamed",
/**
 * Project scope for this operation.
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
 * Matching turn available for continued delivery.
 */
resume: Resume | null,
/**
 * Original input only for an explicit reload of the matching turn.
 */
restore: RestoredTurn | null,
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
 * Configured Runvil providers.
 */
providers: Array<string>,
/**
 * Model settings reported for this request.
 */
models: { [key in string]?: string }, } | { "kind": "catalog",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * Model settings reported for this request.
 */
models: { [key in string]?: number | null } | null, } | { "kind": "storage",
/**
 * Whether the latest save failed.
 */
unsaved: boolean, } | { "kind": "steerRejected",
/**
 * Target turn.
 */
id: string,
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
 * Whether the resource is now absent.
 */
removed: boolean, };
export type TurnEvent = { "kind": "mcp",
/**
 * Identifier of the active turn.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Local name of the chosen server.
 */
server: string,
/**
 * Original tool name as seen by that server.
 */
tool: string,
/**
 * Exact JSON arguments for approval.
 */
arguments: string, } | { "kind": "review",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Whether an earlier explicit command grant covers this step.
 */
automatic: boolean,
/**
 * Entire script submitted by the model.
 */
command: string,
/**
 * Requested working directory.
 */
directory: string,
/**
 * Execution time limit in milliseconds.
 */
timeoutMs: number, } | { "kind": "passages",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Local project label. Absent for a temporary attachment.
 */
project: string | null,
/**
 * Exact virtual file path.
 */
path: string,
/**
 * Search string.
 */
query: string, } | { "kind": "grep",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Project scope for this operation.
 */
project: string | null,
/**
 * Selected path.
 */
path: string,
/**
 * Search pattern.
 */
pattern: string,
/**
 * Search flags presented for approval.
 */
options: Array<string>, } | { "kind": "glob",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Project scope for this operation.
 */
project: string,
/**
 * Selected path.
 */
path: string,
/**
 * Search pattern.
 */
pattern: string, } | { "kind": "listDir",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Project scope for this operation.
 */
project: string,
/**
 * Selected path.
 */
path: string,
/**
 * Excluded entries.
 */
ignore: Array<string>, } | { "kind": "read",
/**
 * Identifier of the corresponding request or resource.
 */
id: string,
/**
 * One-based tool step within this turn.
 */
step: number,
/**
 * Already approved for this exact project file in the current turn.
 */
automatic: boolean,
/**
 * Project scope for this operation.
 */
project: string | null,
/**
 * Selected path.
 */
path: string,
/**
 * Requested starting line.
 */
offset: number | null,
/**
 * Requested line count.
 */
limit: number | null, } | { "kind": "blocked",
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
reason: string, } | { "kind": "toolStarted",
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
 * Exit code when available.
 */
exit: number | null,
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
 * Total tokens for this request only, if reported.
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
text: string, } | { "kind": "answer" } & Reply | { "kind": "failed",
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
export type Event = ServerEvent | TurnEvent;
