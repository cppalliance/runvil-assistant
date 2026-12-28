# The app server: one Rust harness behind the desktop UI

- Source: [Unlocking the Codex harness: how we built the App Server](https://openai.com/index/unlocking-the-codex-harness/), Celia Chen, OpenAI, February 4, 2026.
- Scope: how clients start work, follow it, answer questions and recover the same conversation. The article describes the application boundary. Its companion [Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop/) covers the inner inference loop.
- Evidence: Codex names below describe the article unless marked as a source check. Runvil requirements and tests are design proposals, not claims about shipped behavior.

## Start with one interaction

Ask the assistant to run the project's tests and summarize failures. Watch the command appear, then reload the WebView while it awaits permission. The same conversation should reopen with the same command awaiting the same decision. Approve it once. Watch output arrive in place, read the summary as it streams, then see the turn finish. Returning to the thread should show one user message, one execution and one answer.

Three different facts matter here: the server accepted the request, the command finished, and the agent finished answering. A failed test command can be followed by a successful explanation. The UI needs all three outcomes separately.

## Why the UI needs its own protocol

Codex began as a terminal UI. The VS Code extension needed the same loop plus workspace exploration, progress and changing diffs. Exposing the agent as an MCP tool made those interactions awkward. The first application protocol followed the terminal loop closely and could change with it. JetBrains, Xcode and a desktop client running many agents in parallel made that coupling expensive. A stable contract let clients ship on different schedules.

For Runvil, keep one public description of the work even when the selected model, plugin or presentation changes. A new inference provider should change the adapter and available capabilities. A second view of a running thread should subscribe to existing work. Neither change should require a second agent loop.

## Map the four server responsibilities to Runvil

The article uses “App Server” for both a protocol and the long-lived process hosting sessions. Preserve the lifetime and division of work inside the Tauri process:

1. **Transport.** Codex's stdio reader handles framing. Tauri starts Tokio and Axum, waits for the local origin to be ready and opens the Windows WebView. Axum serves the built SPA. Validate the origin and incoming messages at the socket boundary. One TypeScript connection owner handles requests, replies and subscriptions across view changes.
2. **Message processor.** Translate a validated client action into a Rust operation. Translate the resulting internal events into a small set of stable public updates. A single action may produce many updates and a question back to the user. Keep raw provider events, credentials and private reasoning inside Rust. Publish user-facing progress, tool activity and artifacts.
3. **Thread manager.** Resolve a thread identifier to one live session, loading it when necessary. Concurrent opens of the same thread must attach to the same work. Route independent threads separately so one pending question cannot stall another conversation. The socket owns a subscription; Rust owns the session.
4. **Core session.** Codex core is both a reusable library and a runtime per thread. In Runvil, Assistant Rust code owns the loop, context, cancellation and history. Use Runvil Host for inference, credentials, virtual files and plugin services. Keep a conversation's plugin run alive across turns and reconnects. Resolve turn-specific model offers and permission scopes separately.

The harness also owns defaults, configuration, model discovery, authentication flows and credential state. Codex exposes Sign in with ChatGPT as one example. Runvil should expose provider-neutral account status, choices and supported actions. Derive controls from capabilities. Distinguish a failed catalog lookup from a successful empty result.

Apply the same permission policy to built-in shell and file operations, skills and MCP integrations. Check the concrete operation before dispatch, then enforce sandbox and file boundaries during execution. Finding a tool, selecting a file or loading a skill supplies context, not authorization. A plugin result goes back to the loop for the next inference step and to the UI as public activity.

## Model the timeline

- **Thread:** durable conversation containing ordered turns. Create starts a new identity. Resume attaches to the existing identity and history. Fork gives a separate conversation its own identity and history from the chosen point. Archive changes how the conversation is listed. Define fork boundaries and archive behavior for active work separately before exposing those actions.
- **Turn:** one user-initiated unit of work, potentially spanning several model calls, tool executions and decisions. Keep it active through pauses. Record completion, interruption or failure explicitly.
- **Item:** one typed input, activity or output within a turn. Examples include user and agent messages, a command or a file change. Use stable identifiers for updates. Preserve item order by first appearance even when two activities finish in reverse order.

The article calls approval requests and diffs items at the conceptual level. The wire representation is more specific. A question needs a correlated reply, and an aggregate diff can change across multiple edits. In the [Codex protocol declarations](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/common.rs), `item/agentMessage/delta` targets a message and `turn/diff/updated` targets the turn. Render a decision beside its operation and update the turn's current diff in place. Keep individual file activity available for inspection.

## Follow one turn over the connection

These are Codex reference names, not a requirement to rename Runvil messages.

1. **Establish readiness.** The article's client sends `initialize` once before other methods, with a request ID and `clientInfo` containing name, title and version. The matching result includes a server `userAgent`. Use this stage to settle protocol compatibility, capabilities, feature flags and defaults. The sample shows identity exchange, not a complete negotiation schema.
2. **Choose the conversation.** For a new chat, send `thread/start`, retain the returned identity and reconcile `thread/started` with that same chat. For an existing one, use `thread/resume`. A new connection is not a new conversation.
3. **Submit input.** Send `turn/start` against that thread. Correlate its response with the request and `turn/started` with the work. Render the server's registered user input as an item. If the composer showed a provisional copy, reconcile it by identity, not text. Two identical prompts can be intentional.
4. **Show work immediately.** On `item/started`, allocate the typed row. Apply zero or more type-specific `item/*/delta` updates to that item. On `item/completed`, finalize it with the terminal payload. Replace accumulated preview text with authoritative final text rather than appending it again. A nonstreaming item can go directly from start to completion.
5. **Ask before acting.** A server request such as `item/commandExecution/requestApproval` pauses the affected work. Show the proposed action and scope. Return allow or deny against the request ID. Allow permits dispatch under the applicable policy. Deny leaves the operation unexecuted and gives the loop a decision it can explain or work around.
6. **Finish the answer.** Stream the agent message into one item. Its completion finalizes that message. Wait for `turn/completed` and inspect the outcome before clearing the busy state. A closed connection or a quiet stream is not a completion signal.

Keep RPC correlation IDs separate from thread, turn and item identities. A request ID answers “which call is this reply for?” A turn ID answers “which work am I watching or stopping?” A notification reports a fact and expects no reply. Dispatch incoming questions while ordinary requests are outstanding so the client can answer the question that unblocks its own work.

## Recover without repeating effects

The article's web client can disappear while the worker continues. Apply that rule to a WebView reload or socket loss while the Rust host lives. Persist public thread history and retain active work in Rust. Keep local concerns such as focus, disclosure and scroll position in the SPA.

The existing `ServerEvent::Ready` in `crates/assistant-protocol/src/lib.rs` already distinguishes continued delivery (`resume`) from restoring original input on explicit reload (`restore`). Missed activity follows readiness. Build on that distinction. Treat a reconnect with an intact view differently from rebuilding an empty page.

1. Restore the matching thread, active turn, unfinished items and pending decisions. Establish a precise boundary between restored state and subsequent updates. For example, capture a snapshot with a per-thread sequence and deliver only later events. A gap requires fresh state; a duplicate must not append text twice.
2. Reissue a still-pending question with its original identity. Resolve it once in Rust. A second window answering late should learn the current outcome. If the connection breaks after the click, ask for current state before offering another decision. Never replay the click automatically.
3. If submission loses its acknowledgment, reconcile against registered work before submitting again. Rebuilding a transcript must never call inference or dispatch a tool. While away, a turn may have finished; restore its terminal result instead of creating a new turn.
4. Treat Stop as an explicit operation on one turn. Cancel owned work, settle open questions and preserve completed effects. A late approval cannot restart a stopped turn. Report partial changes and uncertain outcomes honestly. Stopping after a write does not undo it.
5. Distinguish a lost view from a terminated host. A durable transcript can survive process exit while an in-memory tool execution cannot be assumed to survive. On cold start, reconcile interrupted operations before offering retry, especially if a command may already have changed files.

**Reference check:** In [Codex's thread resume tests](https://github.com/openai/codex/blob/main/codex-rs/app-server/tests/suite/v2/thread_resume.rs), `thread_resume_replays_pending_command_execution_request_approval` resumes an in-progress turn, compares the entire replayed request with the original, accepts it and observes turn completion. A companion test covers file changes. This establishes pending-request identity on live resume. Test process restart separately.

## Keep the contract independent of transport

The article describes JSON-RPC lite: requests have a method, parameters and ID, replies correlate by ID, and notifications omit the ID. It omits the `jsonrpc` version field used in strict JSON-RPC 2.0. Codex frames one JSON value per line over stdio. Runvil can use WebSocket message boundaries for the same interaction patterns. An extra child process or a second JSONL parser would solve a deployment problem the in-process desktop does not have.

Define messages and typed errors once in Rust. Generate TypeScript discriminated unions, check generated output for drift and validate untrusted values at runtime. The Codex reference command is `codex app-server generate-ts`. A JSON Schema bundle supports other generators; clients cited include Go, Python, Swift and Kotlin as well as TypeScript. Use the reference for comparison, not as a build dependency.

Ship tested UI assets with their matching Rust host. Keep changes additive where possible, retain old defaults for older clients and gate incompatible new behavior on explicit support. A client that cannot represent a required decision must surface an incompatibility and leave the action blocked. Keep provider-specific wire changes behind the adapter.

### What changes across deployments

- **Local desktop and IDE:** Codex ships or fetches a platform-specific binary and keeps a child process connected over stdio. VS Code and desktop pin tested versions. Xcode can point a stable client at a newer server for core fixes, compaction improvements or new configuration keys. This is why backward compatibility matters even for local software.
- **Hosted web:** A worker checks out the workspace in a container and starts the app server there. Its stdio may be tunneled over a persistent connection. The browser uses HTTP and server-sent events through a backend. The worker owns progress across tab closure. This separates browser delivery from the protocol used near the workspace.
- **Terminal:** At publication the TUI talked directly to Rust core types. Moving it to the same client protocol was a stated plan. A shared protocol also allows a remote host near the compute to keep working while the laptop sleeps. Local in-process hosting has a different lifetime.

### Choose the boundary by the caller's task

- An interactive desktop needs the application protocol for timeline updates, approvals, diffs, configuration, sign-in and model discovery. The cost is maintaining the binding and event handling.
- An existing MCP workflow can call Codex as a tool through `codex mcp-server`. That is the opposite direction from Runvil using an MCP client to reach tools. Tool invocation alone does not describe a multi-turn desktop session.
- A cross-provider agent protocol can coordinate several runtimes but may flatten tool and session details to their common subset. Keep inference portable through Runvil while preserving richer application events. Skills are an example of a capability that can become shared across ecosystems.
- A one-shot automation or CI caller wants structured logs and a final exit status, as in Codex Exec. A server-side TypeScript caller may prefer the Codex SDK's library interface. At publication its language and feature coverage was narrower than the app server's. Neither use case defines the desktop interaction model.

## Verification scenarios

Use deterministic inference and plugin fixtures. Exercise Rust session behavior first, then run the same story through the Axum socket and built SPA. For a reference trace in a disposable Codex workspace, the article gives `codex debug app-server send-message-v2 "run tests and summarize failures"`. Compare ordering and identities, not generated prose.

1. **Streaming:** deliver interleaved item updates, a complete item with zero deltas and final text correcting a preview. Check order, exact final text and one row per item. Delay turn completion and verify that finishing the answer alone leaves the turn active.
2. **Approval:** reload during a command question and repeat with a file change. Compare the restored request with the original. Count dispatches: zero before permission, one after acceptance, zero after denial or Stop. Deliver a second answer and verify the count stays fixed.
3. **Recovery:** drop the socket after submission, during output and immediately after a decision. Let work finish offline. Reattach and compare the visible history with an uninterrupted run, including duplicate-looking user inputs and any artifact updates.
4. **Isolation:** pause one thread for approval while another finishes. Switch views, return and stop only the first. Verify tools, permission scopes and terminal states remain attached to the right thread.
5. **Compatibility:** use an older client fixture with a newer host. Verify known events still render, unavailable capabilities stay disabled and unsupported decisions fail safely. Change the model catalog without changing transcript handling.

**Implementation priority: high confidence.** Verify live resume with a pending approval first. That single interaction tests session ownership, bidirectional messaging, stable identities and protection against duplicate execution. Keep earlier-history browsing, fork semantics and remote hosting separate from that check.

**Open questions:** Which effects can each plugin reconcile after a host crash? Which history and workspace state should a fork inherit? What happens to an active turn when its thread is archived? The article establishes the operations but leaves these policies open.
