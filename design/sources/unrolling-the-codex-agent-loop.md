# The agent loop: how Runvil Assistant builds the next model request

- Source: [Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop/), Michael Bolin, OpenAI, January 23, 2026.
- Companion: [The app server](unlocking-the-codex-harness.md) describes how the desktop follows a turn. This document describes the work inside that turn.
- Evidence: Codex behavior refers to the article at publication. Source checks identify implementation details separately. Runvil design sections describe the intended behavior of the independent Assistant harness.

## One edit, three inference requests, one turn

Ask “Add an architecture diagram to the README.” The assistant reads the file, edits it and reports the change. Then ask “Include the background worker too.” The second turn should start with enough context to understand which diagram and what changed.

Here is one possible first turn. Each request includes everything listed for the previous request plus the additions below.

1. **Read.** Send the instructions, tool definitions, project context and user request. The model requests a read of `README.md`. Rust validates the request, checks permission and invokes the plugin.
2. **Edit.** Append the model's completed output items, including the read call, followed by its matching result. The model now sees the actual document and requests an edit. Rust reviews the proposed operation and records the outcome.
3. **Answer.** Append the edit call and its result. The model produces a final message. Save that message as assistant output before appending the next user input. Return control to the composer.

The file is the primary result. The answer reports what happened. If the edit succeeded but the last inference failed, preserve that distinction so the user can inspect the change before retrying. A question asking the user for clarification can also finish a normal turn. A permission question instead suspends work inside the turn.

## Ownership

Runvil Assistant implements the agent loop and harness in Rust. It owns the decision to sample again, assemble context, review tool calls, consume steering, compact history or end the turn. Use Runvil Host and supporting crates for model clients, credentials, shared message and capability types, virtual files and plugin execution. Exclude `runvil-engine` and `runvil-harness` from the entire dependency graph. Codex is a behavioral reference, not a runtime dependency.

Axum delivers the TypeScript SPA and forwards public events over the application socket. Tauri hosts the Windows WebView. The SPA renders activity and collects actions. Rebuilding a view must never reconstruct a prompt from transcript text or start another inference request.

Keep three representations distinct:

- **Public activity:** what the user submitted, progress, operations, decisions, effects and answers. Preserve this evidence when shrinking model context.
- **Model history:** typed messages, calls, replies and compatible provider continuation items in the order required for the next inference. Some items are opaque and private.
- **Live execution state:** pending reviews, cancellation, active calls, actual grants and budgets. A summary saying the user approved something cannot grant permission.

## Build the first request

The article describes a Responses API request with three important fields. The client chooses `instructions`, `tools` and ordered `input`. The provider turns them into a model-specific token sequence. OpenAI controls the system message and the placement of the first three components: system context, tools and instructions. Other providers may serialize them differently. Preserve the meaning through the Runvil adapter rather than assembling one large string in the UI.

### Instructions and authority

The article gives the role priority as `system`, `developer`, `user`, `assistant`. In Codex, `model_instructions_file` in `~/.codex/config.toml` overrides the model's bundled `base_instructions`, such as `gpt-5.2-codex_prompt.md`. Use one resolved base instruction source per request. Keep model-specific defaults with model configuration.

Build the initial input in this order:

1. **Developer permission context.** Describe effective file access, network access, writable roots and when a shell command requires approval. Codex composes this from templates such as `workspace_write.md` and `on_request.md`. Generate the description from the policy Rust actually applies.
2. **Optional developer guidance.** Codex inserts configured `developer_instructions` as a separate developer message.
3. **Optional user guidance.** Combine personal instructions, applicable project instructions and skill metadata in increasing specificity. Preserve their user role even when a project document contains text claiming higher authority.
4. **User environment context.** Include the current working directory and actual shell, such as PowerShell. Resolve these from the execution environment. The directory displayed in a file browser may differ from the command's working directory.
5. **User request.** Append the submitted content last. Preserve typed text, images and files where supported. In Responses terminology a user `message` contains `input_text`; the prior assistant answer contains `output_text`. Keep attachment access subject to the same file policy as a tool read.

For project guidance, Codex looks in `$CODEX_HOME` for `AGENTS.override.md` and `AGENTS.md`, then walks from the project or Git root down to the working directory. It considers the override, standard file and configured `project_doc_fallback_filenames` in each directory. The article gives a default 32 KiB project instruction budget. Test precedence with both filenames present and test the limit across several directories. The article's list alone does not settle all same-directory selection or truncation details.

When skills are configured, include a short introduction, each skill's metadata and usage instructions. This gives the model enough information to select a skill. Load detailed instructions on demand so unused skill bodies do not consume every request's context.

### Tool definitions and enforcement

The model sees tool descriptions and argument schemas. Rust needs to know who executes each offer and which rules apply. The article illustrates three sources:

- **Harness tools:** `shell` requires a command and can accept a working directory and timeout. `update_plan` requires a plan and can include an explanation. Distinguish a process with real machine effects from a plan update.
- **Provider tools:** the Responses `web_search` example sets `external_web_access` to false. Honor provider capabilities and configured limits. Recognize provider-executed results so a local plugin cannot repeat the operation.
- **MCP tools:** `mcp__weather__get-forecast` illustrates a namespaced function requiring latitude and longitude. Resolve the offered name to the correct configured server and tool. Validate arguments even when the model saw a schema; the example functions use `strict: false`.

The Codex sandbox description in this example applies to its own shell. An MCP server enforces its own execution boundaries. In Assistant, check permissions before dispatching through any plugin and describe the actual scope of isolation for each integration. A shell sandbox cannot constrain a remote service. Discovery supplies information, not a grant.

## Consume an inference stream

The article's Codex client posts to a configurable Responses endpoint. ChatGPT login uses `https://chatgpt.com/backend-api/codex/responses`, API keys use `https://api.openai.com/v1/responses`, and the local example uses `http://localhost:11434/v1/responses` for gpt-oss with Ollama 0.13.4+ or LM Studio 0.3.39+. Azure is another hosting option. These are publication-time examples. Endpoint selection, authorization headers, extra headers and query parameters belong in provider configuration.

The provider tokenizes the input and generates output tokens incrementally. The adapter deals in typed content and events. A text fragment may end halfway through a word or a tool argument. Treat the Responses server-sent event stream as an inference transport distinct from the WebSocket feeding the desktop.

1. `response.output_item.added` identifies an output in progress. Accumulate its parts by item identity. Use `response.output_text.delta` for visible text and reconcile with `response.output_text.done` once. A text boundary is not a turn boundary.
2. `response.reasoning_summary_text.delta` and its completion describe provider summaries. Keep private reasoning and opaque continuation data out of public activity, errors and logs. Map only supported public progress to the UI.
3. `response.output_item.done` supplies a completed item for history. Retain the provider's item ordering. Dispatch only a complete, validated tool request. Never execute from a partial argument string.
4. `response.completed` ends this inference response. Inspect the outcome and pending calls before deciding whether the turn is over. A stream that breaks early requires an explicit failure or partial outcome.

## Decide what happens next

In the article's first tool exchange, the model returns a `reasoning` item with a summary and opaque `encrypted_content`, then a `function_call` with a name, encoded arguments and `call_id`. Append both completed items to the previous input, then a `function_call_output` with the identical `call_id` and the actual result. The call ID links the result to the request even when two calls have the same name and arguments.

For Assistant, use the Runvil exchange operation to assemble a valid history. Give every call in a continued exchange one matching reply, including denied, failed and skipped calls. Preserve the difference between a tool returning an error and a tool successfully reading a file whose contents happen to say “Error.” Keep the full activity available to the user when the model receives a bounded excerpt.

**Source check:** [Codex turn orchestration](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/turn.rs) considers pending input as well as the model's need for another inference. The simplified article diagram omits that race. In [Assistant's turn loop](../crates/assistant-chat/src/turn.rs), `run` reviews the batch, appends `response.exchange(replies)`, then consumes steering. Preserve these distinctions:

- Text alongside tool calls is progress. Continue with the tool results even if the text sounds final.
- Apply steering after the call and reply group. It cannot answer a permission request or reset the tool budget. If steering arrives as the model finishes, continue with it when accepted. Acknowledge it only after the projected request fits.
- When work is complete, return visible assistant text. Assistant treats empty final text as an error and marks a nonstandard stop reason as partial. The CLI returns focus to the composer. In the desktop, preserve any draft and avoid stealing focus from another thread.
- Stop cancels owned work. Record completed effects and keep unanswered or uncertain operations distinct from successful ones. A disconnected view can reattach to the running loop.

At this checkout, Assistant limits a turn to 64 tool reviews, 12 tool errors, a 4 MiB accumulated output threshold and 8 steering inputs. The result that crosses a threshold is retained. Remaining calls receive skipped replies, and the next inference gets a chance to finish without tools. Another request for tools then fails. These are local safeguards, not Codex limits.

## Make repeated requests efficient

### Stateless replay and prompt caching solve different problems

With roughly equal additions each round, sending the entire growing history transfers a quadratic total number of bytes. At publication Codex deliberately omitted `previous_response_id`. Each request could stand alone, including under Zero Data Retention. OpenAI describes retaining a decryption key while the client returns opaque encrypted items for continued reasoning. See [Codex change 642](https://github.com/openai/codex/pull/642) and [Codex change 1641](https://github.com/openai/codex/pull/1641).

Stateless inference still requires the harness to retain the right input. It also says nothing about local transcript retention. Keep opaque items scoped to a compatible provider, endpoint and model context. When switching providers, use a supported conversion that preserves public messages and tool exchanges. If compatibility cannot be established, surface that limitation before sending private state elsewhere. A matching model name alone is insufficient.

Inference usually costs more than transmitting JSON. An exact cached prefix lets a provider reuse earlier computation even when the client resends the full request. With consistent hits, processing newly added prompt material can grow roughly linearly instead of repeatedly processing the whole history. This is an optimization, not a guarantee about latency, generation cost or context capacity.

### Preserve the prefix when the facts permit it

- Keep stable instructions, examples, tool definitions and images identical. Append changing content at the end. Exclude volatile UI state, elapsed time and connection identifiers from model context.
- Give tool offers deterministic ordering independent of plugin discovery timing. Codex once lost cache hits because MCP enumeration order varied. Test with identical tools arriving in opposite orders.
- Treat `notifications/tools/list_changed` as a real capability change. Reconcile current permissions before dispatch. Preserve ordering for unchanged offers and accept a cache miss when the catalog must change. Never keep a revoked tool callable for performance.
- Append changed sandbox or approval settings as a new developer permissions message. Append a working directory change as a user environment message. Preserve the earlier records so prior actions remain understandable. Apply the current policy in Rust immediately, independently of model awareness.
- Expect a model change to alter base instructions and possibly tokenization, tool support and window size. Recalculate the budget. Withdrawing tools at a local limit also changes the request prefix.

Test the actual sequence of provider inputs, not just the displayed transcript. Compare the previous request with the beginning of its successor when configuration is stable. Record request bytes, input tokens, cached tokens when reported and time to first visible text separately. A prefix match establishes eligibility, not a cache hit.

## Budget and compact the working history

The context window covers input and generated output for one inference. A single tool-heavy turn can fill it. Count instructions, schemas, attachments, history and the next exchange. Reserve output space once. Adding usage totals from successive responses counts the shared prefix repeatedly and overstates current occupancy.

**Current Assistant behavior:** [The budget checks](../crates/assistant-chat/src/budget.rs) use Runvil's `precheck`, `estimate_tokens` and `UsageAnchor`. The input limit already reserves reply space. The initial message estimate excludes tool schemas. Later measured usage can account for them while the offer set stays stable. The turn loop discards the anchor when it withdraws tools.

For a known input limit, the current heuristic assumes roughly four bytes per token, caps each tool reply at one eighth of the input allowance and shares half the remaining space across pending calls. It takes the smaller allowance and clamps it to 256 through 40,000 bytes. An unknown limit uses 10,000 bytes per reply. The minimum leaves space for a notice even when the estimate is exhausted. The provider ultimately determines what fits.

An oversized initial request can be shortened or moved to a larger model before work begins. An oversized follow-up may come after a write. Explain that distinction and point the user to activity before retrying. Bounded results and preflight checks reduce overflow risk; they are different from compaction.

### Compaction is a replacement of model input

Early Codex required `/compact`. It sent conversation history with summarization instructions and used the resulting assistant summary as the next input. The article's newer path automatically calls `/responses/compact` above `auto_compact_limit`. The endpoint returns an entire replacement list including a `compaction` item with opaque `encrypted_content`. Preserve that list as returned, not just a human-readable summary or the opaque item in isolation.

**Runvil design:** Assistant owns when to compact and how to resume. Use a supported Runvil capability for the actual operation. The project's [capability notes](../todo.md) identify a gap in public history compaction. Keep the existing explicit budget failure usable until a compatible service is available. Avoid importing either excluded crate to fill the gap.

1. Check before the first inference and again before follow-ups. Trigger early enough to fit the compaction request itself. Recheck after changing to a smaller model.
2. Take a consistent history boundary. Keep tool calls beside their replies. Preserve the active request, unresolved decisions, recent effects and current instructions. Hold new steering separately until the replacement is ready.
3. Validate the replacement for the selected provider and available space. Install it only if the source history is still current. On failure or cancellation retain the original history. If the replacement still cannot fit, stop with a specific recovery action instead of compacting indefinitely.
4. Continue the same turn with the replacement and any subsequently accepted input. Reset estimates tied to the old prefix. Leave public activity, actual grants and execution counters intact. Compaction must never replay a command.

## Verification scenarios

Use a scripted model that records typed requests and a plugin fixture that counts actual executions. Check the outgoing history as well as the visible result.

1. **Two turns:** run the diagram example. Assert three inference requests in the first turn, one read, one edit and one final answer. The next request includes the previous assistant answer followed by the follow-up exactly once.
2. **Broken stream:** split a tool argument across events and disconnect before completion. Expect zero dispatches. Repeat after a confirmed edit but before the final answer. The edit remains visible and a view reload performs zero additional writes.
3. **Mixed batch:** allow one call, deny a second and exhaust the budget before a third. Check distinct correlated replies, one execution and a final inference with tools withdrawn. Insert steering during review and verify it follows the exchange.
4. **Prompt construction:** combine personal, parent and nested instructions, a skill, a shell policy and an attachment. Assert role order, effective limits and stable tool ordering. Change the working directory and approval mode. Verify appended context and enforcement of the new policy.
5. **Window pressure:** force a small window after a successful tool result. Test successful replacement, failed replacement and cancellation. Confirm the same turn continues only when it fits, the original activity remains readable and each effect occurs once. Include the [Codex mid-turn compaction case](https://github.com/openai/codex/blob/main/codex-rs/app-server/tests/suite/v2/thread_sample.rs) where no tool call is pending.
6. **Provider switch:** keep the model label but change its endpoint. Check that private continuation data stays within its original compatibility boundary, public exchanges remain paired and a fresh budget is computed.

**First implementation check: high confidence.** Capture the exact requests in the two-turn fixture. It exposes lost calls, duplicated text, incorrect completion and avoidable prefix changes without relying on a live model's wording.
