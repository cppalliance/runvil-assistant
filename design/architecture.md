# Runvil Assistant: an implementor's guide

Open a project, attach a screenshot and ask Assistant to fix a layout bug. While the first chat waits for permission to edit, ask a second chat to check the library documentation. Reload the window. The first chat should still show the original question. The second should show its sources. Approve once, inspect the changed page and ask for a follow-up. If the model disconnects after the edit, the user should still be able to find out which file changed.

This remains an integration target for editing and other optional services. Generic plugin integration, Files/image previews, independent conversations and durable restart recovery now form the baseline. Use Codex as a guide and adapt the smallest useful solution to Assistant and the available Runvil services.

## What to trust

- **Assistant today** refers to the implementation linked throughout this guide. Use [the manifest](../Cargo.toml) and [lockfile](../Cargo.lock) to identify the Runvil interfaces available in the current build.
- **Codex evidence** refers to the read-only checkout at [b78f3a1](https://github.com/openai/codex/tree/b78f3a1653d39a37b975a8a8c1a0b9e7a6ff1b4e/codex-rs). Codex source paths below start at `codex-rs/`. The Rust source establishes behavior in that component. A terminal shortcut, configuration type or analytics event alone cannot establish desktop behavior.
- **Implementation directions** describe the target. Each linked feature document supplies the user interactions and acceptance cases. Verify unresolved desktop details against the running app and bundle. Build independently of Codex crates and checkouts.

## Assign each decision to one owner

Runvil Assistant owns its Rust harness. Runvil supplies the services that harness calls. Keep the application usable with a local text model, then enable additional behavior from the selected model, available services, project and policy. An unavailable optional service should block only actions that require it.

1. **Desktop:** [Tauri entry point](../crates/runvil-assistant/src/main.rs) owns startup, windows, native pickers, foreground state, OS notifications and shutdown. Start Axum in process on an assigned loopback port. Open the packaged SPA when its origin is ready. Keep application credentials confined to that origin.
2. **Views:** [TypeScript connection owner](../ui/src/connection.ts) authenticates, reconnects and routes events. Views own focus, selection, provisional text, unsent drafts and disclosure. A view sends intent. Rust reports what happened. Closing a view detaches a subscriber.
3. **Boundary:** [assistant-protocol](../crates/assistant-protocol/src/lib.rs) defines the wire types. Generate TypeScript from Rust and validate incoming values at runtime. [assistant-server](../crates/assistant-server/src/session.rs) authenticates, resolves the requested project and routes commands. Keep model calls, plugin execution and retry policy out of Axum handlers.
4. **Work:** [assistant-threads](../crates/assistant-threads/src/lib.rs) owns active tasks, control channels, subscriptions and outcomes. [assistant-journal](../crates/assistant-journal/src/lib.rs) owns durable turn admission, public transcript encoding and interrupted-turn recovery over Core's journal. [assistant-chat](../crates/assistant-chat/src/conversation.rs) owns the conversation, context selection and repeated inference inside a turn. [assistant-inference](../crates/assistant-inference/src/lib.rs) owns model discovery, frozen settings and one response's timeout, preview and safe-error policy. Goals request work through the same admission path as the composer.
5. **Tools:** [assistant-plugins](../crates/assistant-plugins/src/lib.rs) binds offered identities to Runvil packs and invokes them through generic consent/progress callbacks. Plugins own behavior, permission policy, enforcement, and their resources. Assistant selects enabled integrations and supplies generic resources. [assistant-mcp](../crates/assistant-mcp/src/plugin.rs) bridges the selected server through Runvil's public resource APIs.

Keep this dependency direction when adding a feature. A file renderer consumes an authorized artifact revision. It should not reach back through the socket handler to ask the model for the path. The turn loop should run in a test without Axum, Tauri or a browser.

## Reuse Runvil at the service boundary

Use the public services in [Runvil core](https://github.com/cppalliance/runvil-core) and the Runvil plugin SDK. Keep dependency versions in Cargo. When updating Runvil, check the resolved workspace graph for the exact package names `runvil-engine` and `runvil-harness` and reject either, including transitive dependencies. `runvil-engine-types` is a separate package.

### Model selection and sampling

- Follow [catalog.rs](../crates/assistant-inference/src/catalog.rs) and [session.rs](../crates/assistant-inference/src/session.rs). Use `KeyStore::open_default()` and its `model_sources()`, `endpoints()` and `roles()` for configured choices. Share one `BrokerPool` on `Catalog` and use `pool.client(endpoint)?.fetch_models().await` for a catalog refresh. Distinguish lookup failure from an empty catalog. Preserve the selected identity if it becomes unavailable.
- Resolve a submitted selector through `BrokerConfig::new(endpoints).resolve_model(selector)` on that shared `BrokerPool` and attach its descriptor with `with_model_info`. Derive supported reasoning options, modalities, tools and input allowance from the resolved model and actual integrations. Capture that selection for the turn. Recheck permission at dispatch even if an offer was valid at admission. Keep provider authentication, request formats and model-specific defaults behind the adapter.
- The existing inference chain is `model.infer(&sent).options(options).tools(offers).on_event(sink).await`. Use `runvil_context` (`Conversation`, `Projection`, `SharedItem`, `InferenceResponse`, `validate_history`) and `runvil_types` calls and replies through to `history.append_exchange(&response, replies)`. Avoid a second provider client, tool argument dialect or transcript-to-prompt converter.

### Link four external plugins

Link these plugins directly into the Assistant executable as Rust libraries. Register their SDK entries at startup. A linked tool becomes available to a turn only when its resources, model capabilities and permissions allow it.

- **STD** (`plugin-std`, `runvil/std`) supplies file operations and owns their permission policy. Supply the selected workspace through generic Runvil resources. Local file browsing and preview are application interactions independent of model calls.
- **MCP** (`plugin-mcp-client`, `runvil/mcp`) connects to the server selected for the turn. Keep its installation and credentials isolated from the local plugins.
- **Web** (`plugin-web`, `runvil/web`) supplies `web_search`, `web_fetch` and `web_download`. Link with `default-features = false` to disable the DLL entry point and register `entry::<plugin_web::Web>`. Fetching a page by URL uses Web directly.
- **Terminal** (`plugin-terminal`, `runvil/terminal`) supplies `exec_command` and `write_stdin` behind Core progressive discovery (`OfferMode::Dynamic`). Link with `default-features = false` and register `entry::<plugin_terminal::Terminal>`. Native workspace resource grants and helper packaging remain gated on the upstream lifecycle boundaries tracked in [runvil-gaps.md](../runvil-gaps.md).

The [current registration](../crates/assistant-plugins/src/plugins.rs) links STD, Web and Terminal, with a separate MCP installation. Assistant’s loop uses STD for local discovery, Web for online content and progressive discovery for Terminal and MCP.

### Model-facing tool exposure

Build one `runvil_tools::ToolSet` from the turn's rendered descriptors. Tools
owned by enabled STD and Web Plugins use `OfferMode::Static`; all other enabled
Plugins use `OfferMode::Dynamic`. Disabled Plugins contribute neither. Core
owns wire names, schema and collision checks, discovery schemas and call
resolution. Advertise `ToolSet::offers()` and resolve calls against that same
snapshot. The MCP adapter transfers rendered descriptors into that ToolSet;
it keeps only the connection needed to invoke tools.

`Resolution::Invoke` supplies the canonical target and inner call arguments;
dispatch through the existing Pack and generic consent callbacks. Preserve the
original model call and outer ID in history. `Resolution::Reply` is an immediate
discovery answer, retaining its error status and output trust. Discovery and
execution use the same turn budget. Permission cards describe the actual
target operation; activity retains the model's wrapper call. Core discovery
does not authorize execution or validate target arguments against JSON Schema.

This follows Codex's separation of exposure from execution registration in
`core/src/mcp_tool_exposure.rs`, using Core's public resolver instead of a second
Assistant discovery implementation. Large-catalog, consent and recovery tests
exercise this through the existing MCP desktop fixture and real listener.

### Plugin lifetimes

The Installed plugins browser reads static pack catalogs from those same
installations through `PluginSet::pack_catalog`. It adds no attachment or run
and does not discover remote tools. The browser and composer share one selection
callback; inspecting a catalog never creates a chat or changes that selection.
Inspection replies carry a fresh request ID and exact plugin identity. Closing
or changing the view abandons its reply; synchronous catalog work keeps its
existing worker permit until it finishes. Reject oversized complete details
instead of presenting a truncated catalog as complete.

The composer plugin chooser uses names and versions from the existing local and
MCP installations. Drafts retain the user's nullable selection; sent and queued
inputs capture it independently. As with model/effort, only unsent chats enter
draft storage; used chats restore their submitted choice from history. Later
unsent changes on those chats remain window-local until the next submission.
Absent/null selects all installed plugins,
while an empty list suppresses all model tools and MCP discovery. Unknown names
reject the selection without broadening it. Keep local file browsing separate.
This configuration does not grant permission or terminate already-running work.
Steering stays within the active turn's selection; a queued message with a
different selection waits for a new turn. Retry restoration preserves newer
composer choices instead of combining old content with different tools.

- **Process:** register linked entries with `PluginSet::builder().with_plugin(entry::<T>).build()` and attach the set. Keep the MCP installation separate from local plugins. A process-wide installation does not imply process-wide authority.
- **Conversation:** create a `PluginRun` with `begin_run(HostResources::new())` on the attached installation. Await `run.pack(name)` readiness and retain ready local packs across turns with the same selection, Stop and reconnect. Use the existing `PluginSet::attach_selected` to prepare a changed local selection for a new turn; replace the current run only after preparation succeeds. Outstanding turns retain their captured packs. MCP stays conversation-owned, so changing selection gates future discovery and calls without resetting its existing connection lifetime. Keep composer Glob separate from model execution. Release packs and runs when their last conversation/turn owner drops.
- **Turn:** select the offered tools, MCP server, VFS resources and grants afresh. The current [MCP adapter](../crates/assistant-mcp/src/plugin.rs) resolves the selected server, provides `runvil/mcp` through `HostResources::provide` and prepares it with `pack_with`. Supply resources again to the render and call contexts. Check that the exact selected server configuration is unchanged before invoking the plugin. The MCP plugin owns catalog epochs and freshness checks; do not recreate its revision machinery in the Host. A changed endpoint invalidates the old selection. Keep credentials out of local packs and public events.
- **Operation:** resolve the offered identity to its Pack, supply the call resources and generic consent/progress callbacks, and invoke the plugin. The plugin interprets arguments, decides which actions need permission, describes those actions, and enforces the response. The Host renders the supplied action, target, and details without deriving authority from display text. Scope dispatch synchronization to its actual resource lifetime and keep registry locks out of consent waits.

The temporary generic consent choices are Allow once, Deny, and Disable approvals until restart. Disabling review resolves pending and subsequent requests as approved across the process and displays that mode in the window. Store only an in-memory setting. A fresh process requires review again. There is no permission-persistence scaffolding. Cancellation or loss of an enabled reviewer denies its question. Each question has its own identity, progress remains separate from the final result, and approval waiting must not consume an execution deadline.

Check the registered plugin identities in an integration test. With MCP disconnected and search credentials unavailable, verify that STD can still read an approved file and Web can still fetch a permitted public page. Check that only Web receives its search credentials.

When a public service is missing, record the blocked user action and exact upstream gap in [runvil-gaps.md](../runvil-gaps.md), leave the upstream fix to the owner, and move to another unblocked feature. Follow the Runvil shortcomings rule in [AGENTS.md](../AGENTS.md). Do not copy private Runvil internals or classify an error by searching arbitrary file content for the word “Error”.

## Make each thread independently recoverable

Start with [the app server contract](sources/unlocking-the-codex-harness.md). Codex's `app-server/src/request_processors/thread_lifecycle.rs:1415` associates pending request replay with the resumed thread. In `app-server/tests/suite/v2/thread_resume.rs:6429` the resumed command approval compares equal to the original request, including its identity. The file change case starts at line 6537. The observable requirement is the same decision on the same work, not a visually similar replacement prompt.

### Keep admission scoped to the thread

Each `Thread` owns its conversation, journal and latest turn. `start` admits one live turn per chat, up to the process capacity limit, while other chats continue independently. Runvil journal run identities reject duplicate submissions, including after restart. The latest turn supports live reattachment; older committed turns remain available as history. Preserve these distinctions in the [thread tests](../crates/assistant-threads/src/tests.rs).

1. Resolve `TurnKey { thread, id }` against the selected entry for start, resume, Stop, steering and decisions. A stale response must not release recovery bookkeeping for a newer turn in the same thread.
2. Forget checks the selected thread; shutdown stops and joins every live task before dropping packs. Project rename/removal check only live turns with the affected project's stable ID, under the same lock as admission. The UI applies the same project scope using its existing pending chats. Work in another project or without a project does not block an idle project's changes. This admission guard does not serialize tool writes to shared resources; preserve that separate responsibility or require isolated worktrees.
3. One socket multiplexes keyed subscriptions for independent chats. Every turn notification carries the full key in its envelope. Never infer its destination from the selected tab. Derive future Activity views from these existing lifetimes rather than introducing another scheduler.

### Preserve the existing wire semantics

- `Hello` authenticates and supplies recovery state. When history is requested, `Ready.active` discovers live turns even without browser recovery keys. `History` supplies inert completed turns, followed by `HistoryComplete`; `Resumed` distinguishes retained-view replay from a full restore. A history read error remains visible and blocks submission. Continue using `/socket`, bounded retry backoff and a stall deadline renewed by new history progress. Never buffer a consequential command for automatic resubmission.
- `Ask` submits one `TurnInput`. `AskQueued` submits one input and retains the unsent remainder outside model history. `RememberFollowUp` saves draft text and queue state. Acceptance and a final answer are separate facts.
- [Timeline](../crates/assistant-threads/src/timeline.rs) counts authoritative public records in `through`; subscriber cursors read those records from the journal. The current preview and tool progress remain bounded, provisional memory state. Replace the old provisional text on reattach, then append deltas. `Update` commits progress. `Answer`, `Failed` and `Stopped` are terminal. A preview, closed socket or tool result cannot finish a turn.
- `Decide` addresses a turn, invocation step and permission request within that invocation. `Cursor::can_decide` requires the subscriber to have seen the outstanding question. Preserve that check, the committed resolution record and [single consumption](../crates/assistant-threads/src/approvals.rs). Multiple questions from an unfamiliar plugin use the same generic mechanism.
- `Steer` identifies both the observed turn and instruction. Keep the queued row until `Steered` confirms admission. On rejection or a stale target, preserve the text for an explicit next send. Reconcile an edited queue row by identity and admitted content, not text alone.

### Separate three kinds of state

**Public history** answers “what happened?” Keep ordered facts for admission, decisions, dispatch, confirmed effects, artifact revisions, citations and terminal outcomes. **Model history** answers “what can this provider consume next?” Keep validated exchanges and compatible private continuation data separate from public facts. **Live state** holds channels, timers, cancellation, packs and current grants. Rebuild these under current policy. A transcript cannot confer authority.

`Conversation::execute` retains successful exchanges, including partial answers, and leaves its in-memory model history unchanged on error. Public tool facts are committed independently, so a failed final answer cannot erase their recorded outcomes. A private checkpoint is acknowledged before it becomes current in memory. If the acknowledgment is lost after a successful commit, admission reconciles from the journal before the next turn. Hot reconciliation preserves the existing plugin run; cold restore creates fresh runtime resources and restores no grants.

The public `runvil-journal` owns durable storage, run identities, receipts and private checkpoints. [The domain journal](../crates/assistant-journal/src/lib.rs) runs Core's synchronous operations in the blocking pool, owns ordering across cancelled waits, and provides recording and replay operations without exposing raw writers. [The archive adapter](../crates/assistant-threads/src/archive.rs) opens one journal per conversation and enumerates application-owned directories without a second index. Desktop startup opens durable state before the window; invalid or unavailable storage fails startup. This development migration uses fresh journals and does not implement old-schema conversion. Keep the application adapter limited to its record contract:

1. Commit invocation intent before entering a plugin. Commit permission requests and resolutions through the generic consent path before releasing the decision. If recording fails, stop before that invocation. Use plugin-supplied descriptions; additional artifact or revision metadata requires a supporting service, not a plugin-specific Host branch.
2. Commit the reported tool result before another model request. A crash between dispatch and recording can leave an external change. Cold recovery marks unfinished turns interrupted and does not retry tools, replay approvals or recreate temporary file access. Preserve uncertainty unless a supported operation lookup or newly approved read establishes the outcome. Local deduplication cannot guarantee exactly-once external effects.
3. Publish committed public facts and keep private model checkpoints out of the UI. Validate restored model history through Runvil. The journal supplies durable replay; keep only provisional previews, control channels and current grants in memory. Historical rendering never enters the active controller or restarts a queue.
4. Stop targets one turn, blocks new dispatch, cancels owned work and settles pending decisions. Drain known results before reporting the terminal outcome. Remote MCP work may outlive the local wait. Codex `app-server/tests/suite/v2/turn_interrupt.rs:342` checks interrupted approval resolution across restart. Test the uncertain dispatch case separately.

## Drive the next inference

Follow [the agent loop](sources/unrolling-the-codex-agent-loop.md) and extend [turn.rs](../crates/assistant-chat/src/turn.rs). In Codex `core/src/session/turn.rs:911` another sample can be required by the model, pending input or prompt resumption. The same file handles completed output items near line 3656, response completion near 3987 and tool drainage near 4273. A provider response ending is a decision point inside a turn.

1. **Build context.** `Conversation::prompt` forks a copy-on-write `runvil_context::Conversation`, appends workspace context and reviewed instructions, then appends the new message. Only records starting at the user message commit back into saved history. Preserve role and scope when adding project guidance, permission descriptions, skills and attachments. Keep tool ordering deterministic. Reuse a stable prefix where possible, but reapply current policy immediately. Test the actual provider messages rather than the rendered transcript.
2. **Check fit.** Use `runvil_context::TokenBudget::new(model.model_info(), options.max_tokens)`, `Projection::precheck`, `Projection::anchor` and `TokenBudget::tool_reply_bytes` in [turn.rs](../crates/assistant-chat/src/turn.rs). The input allowance already reserves generation space. The initial estimate misses schemas. Anchor later estimates to measured usage when `prompt_tokens > 0`, and invalidate measurements on model, prefix or offer changes. Never sum successive full prompts to calculate current occupancy.
3. **Sample and review.** Stream only public text. Read `pending_calls()` from the completed response. Pair each accepted, denied, failed or skipped call with its reply. Preserve call order and use `Conversation::append_exchange` to validate and alias the group. Keep full public activity distinct from bounded model excerpts. Today the turn limits are 64 reviews, 12 errors, a 4 MiB output threshold and eight steering inputs. Exhaustion withdraws offers and lets the model finish with the evidence already available.
4. **Consume steering.** Append accepted instructions after the exchange, check fit, then acknowledge. If calls or admitted input require follow-up, sample again. Otherwise inspect `visible_text()` and `stop_reason()`. Preserve partial answers and reject an empty final answer. Keep approval waits distinct from a final clarifying question that returns control to the user.
5. **Protect private replay.** The guard binds private blocks to `ModelId`, canonical endpoint URL and wire dialect obtained from the public Model API. That binding survives checkpoint restore. Repointing the same selector rejects continuation before inference or MCP discovery; restore the original route or start a fresh chat. Never smuggle private blocks into text or add a fallback projection without a supported Runvil operation.

**Compaction:** Codex `core/src/session/turn.rs:1817,1885,1979` checks before sampling, on model transitions and during automatic compaction. `core/src/compact_remote_v2_installation.rs:229` combines active context, provider output and retained media before installation. Treat compaction as a validated replacement of model input. Keep the original until the replacement fits and its source revision is still current. Queue new steering separately, retain complete call pairs and reset the usage anchor. Leave effects and grants outside the replacement. `runvil-context` now exposes `Projection::admission` and `Projection::compact`; until Assistant wires automatic compaction and summary persistence, preserve the explicit overflow error and distinguish initial rejection from failure after tools ran.

## Build features on those boundaries

### Projects, images and generated files

The Files panel keeps its preview on the left and a live file tree on the right. Opening another file preserves tree expansion and filtering; Reveal focuses its tree entry without replacing the preview. The outer panel and inner tree divider resize locally with pointer and keyboard bounds. Sizes survive hide/reopen within the window. Existing project requests and stale-response guards remain authoritative; this layout adds no filesystem or persistence service.

Full view belongs to that same viewer: it retains the DOM and split width,
keeps the tree divider available, and disables the outer divider. Collapsing
preserves the mode; closing resets it. Explicit chat selection reveals the
chat through the existing operation. Quick open forwards one search action
through the viewer and project browser to the existing tree filter. Menus,
palette and shortcuts invoke these same owners; no second picker, search
index, file cache or persisted layout is introduced. The commands reference
and installed bundle's full-view controls guide these interactions.

File tabs own source identity, ordering and active selection while keeping
one preview renderer. Project identity is project plus path; attachment
identity is the supplied snapshot. Project activation rereads through the
existing browser, whose request generation rejects obsolete results. Tabs
retain no extra project bytes. Removed attachment owners release their tabs.
The existing bounded per-chat close history retains project paths and weak
snapshot references; reopening checks the current project or live snapshot.
Codex's active-tab and close-last-tab bundle behavior informs this independent
implementation, without its preview-tab promotion or persisted tab machinery.

The installed Codex webview bundle provides the interaction reference: `417083.3999cadad0.js` composes preview then tree in a flex row; `262604.8fe60725b1.js` places the tree's resize handle on its left edge; `509236.1786ba97b3.js` separates closing a tab from collapsing the panel. Assistant retains its single-tab close behavior and window-local widths. It adapts reference starting widths (600 for the outer panel, 250 for the tree) to available chat/preview space. This is bundle evidence, not a claim of live interaction parity or a requirement to reproduce Codex's tab/state machinery.

[Projects](sources/projects.md) determine where work runs. Codex `app-server-protocol/src/protocol/v2/thread.rs:98` accepts runtime roots and `core/src/session/turn_context.rs:338` materializes permissions against them. Assistant's [project storage](../crates/assistant-server/src/drafts.rs) currently registers one folder per project. Migrate each existing folder to the first primary root while retaining the project ID. Save membership, primary choice and revision together. Keep the thread's starting directory and checkout separate from the project's default. A primary change affects new chats. A removed root revokes future access even for older chats.

Resolve a file selection against its root and revision before preview, model read, annotation or write. Distinguish browsing, selecting, reading and editing. A mention selects context; Rust checks actual rights at use. Start a project-free chat with empty project scope. Associate changes with the correct checkout and root so staged, unstaged and last-turn review answer different questions.

[Image inputs](sources/image-inputs.md) enter through [attachment.ts](../ui/src/attachment.ts) and [composer-files.ts](../ui/src/composer-files.ts). The Tauri entry point disables native drag handling. Keep DOM drop as the sole owner. It currently accepts drops without requiring Shift. Verify the intended modifier behavior before restricting it. Assign an attachment ID and position before decoding, ignore late results after removal and preserve the draft if validation fails.

Codex `user-input/src/local_media.rs:20` snapshots bounded media and `local_media_tests.rs:82,112` exercises invalid and oversized inputs. Extend [question.rs](../crates/assistant-chat/src/question.rs) beyond signature and size checks with bounded decode and model compatibility checks. Submit ordered typed content. Keep images out of the shell. Reload must reference the submitted snapshot rather than silently reading changed bytes.

[File previews and annotations](sources/artifacts-viewer.md) start with `preview_file` in [inbox.rs](../crates/assistant-server/src/inbox.rs). Codex `core-plugins/src/artifact_operation.rs:51` recognizes attributed create/edit markers and `core/src/tools/events.rs:150` records analytics. A marker establishes intent, not a successful write. Publish an output identity from a confirmed operation with producing turn, root, revision, format and checks. Track write, rendering and verification outcomes independently.

Use revision-bound locators for slide regions, cells and passages. Revalidate before editing and request a fresh selection on ambiguity. A late background preview cannot replace the foreground document. Keep the last successful PDF beside newer LaTeX source when compilation fails. Treat interactive HTML as untrusted content using the browser isolation boundary below. Unsupported rendering still leaves the output and reported checks available.

### Browser and search

[Browser](sources/browser.md) requires an unprivileged browsing view and separate profile. Preserve the application navigation restriction and token injection in `crates/runvil-assistant/src/main.rs:108` and the listener checks in [server.rs](../crates/assistant-server/src/server.rs). Keep application IPC, credentials and the control socket inaccessible to browsed pages, including localhost previews.

Codex `config/src/browser_use.rs:9` distinguishes history, default origin policy and per-origin operations. `core/src/config/managed_config_tests.rs:971` covers managed disabling. Implement enforcement independently in Rust at navigation, redirect and action time. Apply mandatory restrictions before exceptions and defaults. Check browsing, upload, download, history and full inspection separately. Suspend capture during manual sign-in. Tie page comments to tab, document generation, URL, viewport, element or region and captured evidence. A reload invalidates a stale action target even if the URL is unchanged.

[Web search](sources/web-search.md) is a separate operation from project Grep or browser navigation. Codex `core/src/tools/hosted_spec.rs:14` omits disabled search, turns external access off for cached mode and distinguishes indexed from live search. It also passes filters, location, context size and supported media. `core/src/tools/spec_plan.rs:1509` gates availability. Do not equate a search provider's index with a contractual offline or cached-only mode.

Route Assistant web operations through the linked Web pack. Supply the Host's `runvil/web-search` resource only to Web at call time so credential changes take effect between calls. Let the plugin handle search requests, pacing and page extraction. Check search availability independently from fetch and download. Review the destination and file grant before a download. Use the isolated browser for localhost previews because Web's fetch policy targets public HTTPS resources.

Check whether filtering constrains the outbound request or only returned results before promising a domain policy. Offer a route only when it satisfies the selected mode and restrictions. A provider-executed search is already executed; map its result into activity instead of dispatching it again.

Record the effective mode, query, outcome and validated source links against the turn and call. Attach citations to the claims they support. Distinguish zero matches from failure and publication date from retrieval time. Require an explicit choice to change freshness guarantees. Restore citations from recorded evidence, never by repeating a search. Compare `app-server/tests/suite/v2/web_search.rs:176`.

### Commands, slash actions and preferences

Window zoom uses the installed Tauri WebView API through one UI owner and
the existing exact-origin Windows capability. Menus and shortcuts share
confirmed scale, bounds, serialized latest-target changes and retry feedback.
Image-dialog shortcuts keep their own precedence. Page load explicitly resets
native scale, so UI state cannot silently disagree with a retained WebView
zoom factor. This window-local control adds no saved preference or Runvil
service. The commands reference guides its interaction; installed bundle
inspection did not establish exact whole-app Codex zoom parity.

Native fullscreen has its own small window owner. F11 and View use Tauri's
public state and fullscreen operations through the existing origin-scoped
capability. The platform owns prior window placement; Assistant adds no
geometry cache or persisted fullscreen setting. Explicit failures report
without taking focus or blocking other commands.

Edit captures the menu's originating text field and uses native editing
operations to preserve selection and undo. Composer-specific attachment and
queued-edit behavior is invoked only for the composer. An asynchronous
clipboard result must still match its original field, chat, value and
selection before it can change text.

Search chats reads submitted prompts and completed replies from the existing
public transcript records, including records rebuilt by cold history. It adds
no search index or persistence layer. Each matching chat supplies an excerpt
and its first matching turn; title/draft search and Ctrl+F keep their roles.
The same record supplies single-turn Markdown for the completed-answer action,
while whole-chat Markdown reuses that formatter. Attachment names and public
activity summaries remain copyable; attachment bytes and provisional/private
state never become export or message-search sources.

The implemented command palette is a small picker over existing action callbacks,
opened through View or Ctrl+Shift+P. It reuses search filtering and keyboard
navigation, rechecks availability at dispatch, and closes before handing focus
to another dialog. Ctrl+K remains chat search. The installed bundle's existing
action dispatch and the commands reference guide this interaction; no additional
command service or execution route is introduced.

Implemented Settings exposes send-key and Light/Dark/System choices through the existing appearance and atomic draft-storage owners. Menu and shortcut open the same dialog while the composer remains mounted. Failed persistence leaves choices applied in this window and offers an explicit retry. The installed Codex bundle confirms the Settings command and shortcut; it is interaction guidance, not a dependency. The broader registry and configuration ideas below are future reference, not prerequisites for these controls.

Use [commands](sources/commands.md), [slash commands](sources/slash-commands.md) and [settings](sources/settings.md) as inventories for one action registry. A definition supplies a stable action ID, contexts, labels, bindings, argument shape, availability and effect. Distinguish opening a picker, editing a draft, changing a preference, steering and submitting. Resolve keyboard, menu and slash actions through the same handler. Rust revalidates consequential actions. A deep link can prepare an editable draft or select an authorized resource; it cannot grant access or send the draft.

- Codex `tui/src/keymap.rs:2514` validates conflicts. Assistant [shortcuts.ts](../ui/src/shortcuts.ts) maps Ctrl+K to chat search today. Moving it to the command menu changes muscle memory. Update menus, help, accessibility hints and bindings together. Preserve Search chats as an action. Give terminal clear and binding capture precedence in their own focus contexts.
- Codex `tui/src/slash_command.rs:188` separates inline arguments from availability. `tui/src/chatwidget/slash_dispatch.rs:1133` handles goal controls. Retain the existing [model picker](../ui/src/recent-models.ts). Recognize executable slash actions at the first non-whitespace token, preserve literal paths and prose elsewhere, and distinguish selecting a suggestion from executing a request. Test the existing inline picker separately before changing it. Never convert an unsupported command into a silently submitted prompt.
- Resolve input composition, modal or picker handling and queue editing before the Enter preference. Then decide whether a send steers or queues. [follow-ups.ts](../ui/src/follow-ups.ts) currently snapshots plain text. Recover attachments only when their backing data survives. Avoid restoring a misleading text-only version of an attachment-dependent request.
- Codex `app-server/src/config_manager_service.rs:355` checks expected versions. Apply the same idea to settings and project edits. Compare the saved revision, validate scope, commit atomically and broadcast the applied revision. A conflicting window keeps its attempted change for review. Store application preferences, machine instructions and thread choices at their respective scopes.

### Long-running work, Activity and recovery

Implemented Activity derives one row per chat from the existing controller's typed pending approval, running/stop state and session-local unread marks. It adds no scheduler or notification service. Mark all read takes a synchronous snapshot; later terminal events can mark a chat unread again. Opening or reading Activity never answers a permission request. OS notifications and the continuation modes below remain future work requiring their own supported service boundaries.

[Long-running work](sources/long-running-work.md) has two distinct lifecycles. Codex `ext/goal/src/runtime.rs:443` holds a permit across checking deferral, reading the active goal and calling `start_goal_turn_if_idle`. `state/src/runtime/goals.rs` stores goal state. This is evidence for between-turn continuation. The desktop's same-turn Persistent mode is a separate requirement.

- **Goal:** save objective, criteria revision, verification results, status and next eligible check. Serialize edit, pause, clear and continuation admission per thread. Recheck the revision and idle state when waking. Invalidate superseded evidence on edit, stop scheduling on clear and block repeated empty continuations. Codex `app-server/tests/suite/v2/thread_goal_empty_responses.rs:36` exercises three inactive continuations.
- **Persistent:** expose only with supported behavior and settings. Keep one turn through steering and timed rest. A Rust timer owns waking; resting consumes zero inference requests. Recheck cancellation, user input, policy and completion criteria before continuing. Treat a pending approval separately from a pause. Stop invalidates outstanding wakeups. Neither mode relaxes the tool budget or permissions.

[Notifications](sources/notifications.md) and [troubleshooting](sources/troubleshooting.md) should read the same state. Codex `app-server/src/thread_status.rs:441` distinguishes pending permissions from user input. Add a typed question state rather than treating every question as a tool approval. Derive one Activity row per chat from progress, pending decisions and unread position. Mark all read records a cutoff so later events stay unread.

Tauri requests OS delivery only for new eligible transitions, applying foreground state, event-specific preferences and Windows permissions. Opening an old alert resolves its target to the current outcome. Dismissing or reading cannot decide a request. On reconnect rebuild Activity without replaying notifications. Diagnostics should identify the affected provider, project, operation, last confirmed effect and safe next action without exposing secrets. Preserve unsent text when setup fails or steering loses a race.

## Implementation order and release checks

1. **Prove independent admission and replay.** Pause chat A on an approval, finish B and reconnect both through a real Axum listener on port zero. Compare the original question, accept from one subscriber and reject a late answer from another. Assert one plugin execution. Stop A in a separate run and verify B stays usable.
2. **Prove effects survive failure.** With a counting plugin and scripted model, fail after a write but before the final answer. Check public evidence separately from valid model history. Exercise cold restart before dispatch, during uncertain execution and after a confirmed result. Hold automatic retries until these cases are distinguishable.
3. **Exercise the shared loop and desktop together.** Record actual messages for a read, edit, steering input and answer. Change the endpoint behind an unchanged selector. Exercise an oversized follow-up. In WebView2, switch chats during attachment loading, remove a root after approval and resolve conflicting shortcuts. Check that the correct draft survives each rejection.
4. **Add optional services independently.** Test blocked browser redirects, stale annotations, unavailable search modes, late preview results and notification replay with fixtures. Run goal continuation only after admission and recovery are reliable. Race pause and clear against a due wakeup. Assert the number of inference requests as well as the visible outcome.

For each slice, run the owning Rust tests, protocol generation and drift checks, UI type and interaction checks, then the integrated desktop gesture and its failure path. Recheck the resolved dependency graph after adding a service. Follow [the repository verification rules](../AGENTS.md) before a commit. The Codex tests cited here are behavioral references, not dependencies or evidence that Assistant already passes them.

**Priority:** preserve the implemented per-thread admission, generic consent and journal boundaries while delivering the next visible features. Extend these owners when a concrete interaction requires it; do not rebuild their storage or execution machinery in parallel.
