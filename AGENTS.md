---
description: Design and review software from the caller's perspective.
alwaysApply: true
---

# Design Principles: start with what the user writes or does

Start with a real task. Show the caller's code or user actions, state the expected result and work backward to the smallest interface that delivers it. Require a concrete need from practice for every addition; symmetry and hypothetical callers fall short.

- Judge simplicity by what the caller must know, decide and get right. One function can still force every caller through a fragile sequence.
- Make the common, safe action shortest. Ship only what callers use today, shaped so a likely next need stays a small edit. Give different promises or destructive actions distinct names, like opening a store versus creating a temporary one.
- Prevent mistakes through the interface. Rule out invalid states with types, validate untrusted input at each boundary into a type downstream code can trust, and either return a typed outcome or expose any state needed to check a precondition.
- Give each decision one owner. Enforce shared rules inside the module; when applications make different promises, let them choose the policy and have the module apply it. Keep one policy's code together so it changes in one place.
- Make results and identifiers compose into the next call, including across retries, restarts or processes when needed. Solve repeated conversions, cleanup and recovery once.
- Promise only what callers need so internals stay free to change. Define what stays true after every outcome: on failure, timeout or cancellation, state what may have changed, what stays usable and when retry is safe.

# How to discover design defects

Do Steps 1-3 as working analysis, then write only Step 4's report (or, for an unbuilt draft, fold earned fixes into the design and note what the check caught plus open questions).

1. **Get a fresh reader.** Start a new subagent with a clean context, sending only a realistic task and what callers see: public declarations, referenced types, docs, examples or screens. Hold implementation, existing callers, tests, warnings and your hypotheses for Step 2 (in one session, predict from that written surface alone before reading private code or tests). Prompt the reader:

   > Use only the supplied material; do not read files, search or run tools. Walk through finishing the task, recovering from failure and handling one plausible requirement change, using scenarios from the task when given or choosing realistic ones if left open. Show exact calls or actions, expected results and next steps. Where you hesitate, state the question, your first answer and what in the material or its gaps suggested it. Stop before proposing fixes.

2. **Compare with the evidence.** Check the reader's predictions and held-back warnings or hypotheses against documented promises, existing callers, tests and the implementation or intended design. Distinguish documented guarantees, relied-on behavior omitted from docs, incidental details of today's code, active defects and open questions. Focus on surprises and gaps that hurt a caller or block a likely change.

3. **Trace to causes.** Group related symptoms under the decision behind them and keep independent issues separate. Follow values across calls to spot repeated conversions, hidden rules or split policy. Change one policy or representation on paper to see which callers and tests move together and who should own it. Note where an interface trap or split policy breeds caller mistakes or bugs, and where code or docs break a sound contract.

4. **Weigh the smallest fix.** Try existing operations or clearer docs before adding surface, and check that any new promise keeps needed representation changes free. Rank findings that earn a change by mistakes prevented, work saved and migration cost. Cite the evidence and state either the exact change and its new or existing verification test, or the missing evidence needed to choose a fix; show before-and-after caller code when call sites change, and when signatures or behavior change, check for silent meaning shifts in existing callers and weigh the tradeoff against today's design. End with what stays unchanged (including incidental behavior left unpromised) and why, plus open questions.

# Runvil Assistant

This is the permanent design document. **Never edit it during project work.**
Keep decisions in progress, priorities and handoffs in the tracked root
`todo.md`. The design and review rules above are copied verbatim from
`api-design-rulebook.md`. Apply them to **every interface** in every language,
including Rust, TypeScript, plugins, protocols, build tools and the GUI.

## Highest priority — Codex harness architecture

**Codex is the architectural and behavioral specification. Runvil is the
implementation foundation.** Audit the existing harness before building
more features on it. Resolve architectural mismatches before adding work
that depends on them. Recheck each new or changed boundary against Codex.

1. Start with the user interaction and predict how it behaves on success,
   interruption and recovery. Trace it through the read-only local clone
   at `../codex` (`C:\Users\Vinnie\cursor\codex`, [upstream](https://github.com/openai/codex)).
   Use `codex-rs/core` for orchestration, `codex-rs/app-server` for session
   lifetimes and `codex-rs/app-server-protocol` for messages and events.
   Check the integration tests in `codex-rs/app-server/tests/suite/v2`.
2. Use [Unlocking the Codex harness](https://openai.com/index/unlocking-the-codex-harness/)
   for the reasoning behind the server and client responsibilities. Use
   [Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop/)
   for prompt construction, tool calls, context management and caching.
3. Implement the same responsibilities, state transitions and observable
   behavior independently in Rust. **Do not depend on Codex crates**, vendor
   their code or require a Codex checkout to build, test or run. Use the
   reference tests to design our own checks. Explain necessary differences
   with a concrete user or Runvil constraint and a test for the outcome.

Keep inference provider agnostic. Use Runvil's model, message, capability
and plugin abstractions. Derive available behavior from the selected
provider's capabilities. Keep provider-specific authentication, wire formats
and model assumptions out of the shared harness and UI.

### Conversation lifecycle

- A **thread** is the durable conversation. Rust owns its history and active
  work independently of a window or socket. A **turn** is one unit of work
  initiated by user input. Its ordered, typed **items** include messages,
  tool calls, approval requests and diffs. Preserve stable identities through
  streaming, cancellation and resume.
- Use a bidirectional application protocol over the existing WebSocket.
  Translate internal events into UI updates for start, incremental changes
  and completion. Support server requests for decisions. The UI renders
  these events and sends user actions. Keep tool execution in Rust.
- Treat disconnect and explicit Stop as distinct actions. On reconnect,
  restore the current turn, unfinished items and outstanding questions.
  Show the same pending approval with its original identity. Never resubmit
  a prompt, replay a decision or execute a tool again just to rebuild the UI.
- Use the Runvil MCP client to connect the harness to tools. The harness
  checks permissions before dispatching a call through a plugin. For progressive
  tool discovery, consult `../lean/crates-engine/runvil-engine/` read-only
  alongside Codex's `codex-rs/core/src/mcp_tool_exposure.rs`. Let the model
  find relevant tools on demand. Discovery alone grants no permission.

## Codex is the product specification

For in-scope features, reproduce the look and behavior of the working Codex
desktop app exactly, one interaction at a time. Keep Runvil branding.
Use [ChatGPT Learn](https://learn.chatgpt.com/docs/features) for feature
descriptions and intended workflows alongside the local references.
**When in doubt, look in the Codex bundle.** Let Codex answer routine design
questions, including what appears on first launch and what happens on return.

**Out of scope** are Dots (including ChatGPT Dots), ChatGPT Spaces, Pets,
Codex Micro, Codex Skydive and Sites. Skip them even when they appear in a
reference.

1. Start with the visible control. Record what you think it does, then try it
   in Codex. Observe the states before, during and after the action, including
   how to cancel, recover or return. Keep the initial prediction for review.
2. Use the available Codex bundle. Nearby builds are close enough for reference.
   On Windows, start at the Codex package's `app` directory under
   `C:\Program Files\WindowsApps`. Inspect `resources\webview.asar` for the HTML,
   CSS, JavaScript, labels, icons and fonts. Follow a visible label or message
   ID to its controls, event handlers, state and styles. Check
   `resources\app.asar` for desktop behavior. Chunk names change across builds.
3. Use the **same icons and fonts**. Trace the actual glyph, size, stroke,
   font family, weight, line height and fallbacks used by that element. A file
   in the archive alone doesn't establish where it appears. Match wording,
   layout, spacing, colors, emphasis, animations and their timing.
4. Compare the same task side by side at matching window size, display scale,
   zoom, theme and data state. Check screenshots for appearance and repeat the
   interaction for behavior. Compare hover, focus, shortcuts, selection,
   scrolling, disclosure, persistence and recovery. A screenshot alone cannot
   establish parity.
5. Distinguish observation, bundle evidence and inference. If the running app
   and bundle disagree, check build, settings and state. If an element's purpose
   or behavior remains unclear, **skip it and move on**. Leave a short note in
   `todo.md` if it matters to a later story. Never invent a substitute control
   or let one mystery block the rest of the app.

## Apply the caller's perspective to the UI

The person using the app is the caller. A control is an operation. Its label,
placement, enabled state and default convey what it accepts. The visible change
and the next available action are its result.

- Walk through a routine task, a failure and a change in circumstances using
  the user's own actions. Ask what they must know, decide, remember and repeat.
  For launch, opening the app should be enough to reach the composer. The app
  takes care of starting the server, locating the UI and connecting to it.
- Give each decision one owner. Apply validation and recovery consistently
  across clicks, keyboard shortcuts and menus. Preserve the choices Codex gives
  the user. Follow a draft or selection across actions just as you would follow
  a value through API calls. Look for avoidable retyping and lost context.
- Before inspecting code, record questions like “If I stop this turn, which
  commands have already run?” Check what the interface communicates, what
  changed, what survives and whether retry can repeat an effect. Compare the
  answer with the actual events and tests.
- For activity, trace the whole gesture from the dimmed elapsed-time label
  through the grouped command count to one shell invocation and its result.
  Check singular and plural labels, updates while open, collapse, keyboard
  focus and reading position. Use real public events and timings. Keep private
  reasoning out of the transcript.
- When reviewing a discrepancy, identify the exact gesture and state, show
  Codex's result beside ours, locate the responsible code and give a test that
  reproduces the difference. Fix the cause once for all affected paths.

## Start here, including after compaction

1. Read this file and `todo.md`. Check the latest user direction, current branch,
   working tree and recent commits. Respect work in progress and any pause for
   discussion. Resolve discrepancies against the code, tests and user decisions.
2. Name the **one thing the user should be able to do next**. Walk through the
   action and expected result before opening implementation files. If the story
   is in progress, resume from its last verified point.
3. Choose the smallest change that delivers that result. Carry it through the
   interface, Rust and tests as far as the interaction requires. Justify every
   new control, dependency, type and crate by a need in that story.
4. Update `todo.md` when the story, evidence or next action changes, before a
   handoff or compaction, and with each commit. A fresh session must be able to
   resume from the repository alone.

Keep `todo.md` near 1,000 tokens with a hard limit of 2,000. Include one active
story, its observable acceptance criteria, the last verified state, the next
action, open decisions or blockers, and a short ranked list of other outcomes.
Delete completed work, stale guesses and superseded plans. Git holds the history.

## Main context and three parallel subagents

**The main context orchestrates. Keep three subagents working concurrently
throughout active development.** Use the existing detached worktrees beside
this checkout. Each subagent works in its own directory.

| Subagent | Worktree | Usual responsibility |
| --- | --- | --- |
| `threads` | `../runvil-assistant-1` | Thread lifetime, recovery and integration tests |
| `agent_loop` | `../runvil-assistant-2` | Agent loop, inference and plugin behavior |
| `desktop` | `../runvil-assistant-3` | Webview interactions and Codex UI parity |

1. At startup, after compaction and on every 30-minute heartbeat, check
   the live roster, assignments, worktree heads and diffs against `todo.md`.
   Resume active work without duplicating it. Give idle agents follow-up
   work and replace missing agents. Recheck **when each agent finishes or
   blocks**, without waiting for the next heartbeat. If capacity prevents
   three workers, record the blocker and retry as soon as a slot opens.
2. The main context sets the story, acceptance criteria and shared contracts.
   Assign each worker a distinct outcome, exclusive paths and focused checks.
   Keep all three busy with independent tests, diagnosis or preparation for
   the next story when the current change cannot be split three ways.
   Record current assignments, evidence, blockers and next steps in `todo.md`.
3. Workers agree on interfaces directly with each other and alert the main
   context before changing scope. Report changed paths, checks and remaining
   risks. Leave edits in the assigned worktree. Only the main context stages,
   commits, pushes or updates shared tracking files.
4. The main context reviews each diff, integrates only the assigned changes,
   runs the combined checks, desktop tests and authorized live diagnostics,
   then commits and pushes from the main checkout and tracks CI. Sync all
   three worktrees to each tested commit, preserving in-flight changes.
   Stop on conflicting edits and reconcile ownership before proceeding.

## Story priorities

After addressing the architectural prerequisites, prioritize Codex agent
loop parity. **Land one UI feature for every two agent-loop features.**
When a UI feature gates agent work, deliver it first and count it toward
that balance. Track delivered features in `todo.md` across handoffs.
Count user-visible outcomes, independent of how many commits they took.

- For the loop, prioritize context enrichment, steering, tool calls and
  results, compaction and efficient inference. Expand Runvil plugin coverage,
  especially the MCP client and progressive tool discovery.
- For the UI, prioritize project file access through `@` mentions and the
  right-side panel's folder view, Markdown previews and diffs. Selecting a
  filename grants no access to its contents.
- Defer restoring earlier transcript history until after file access,
  approvals and tool reliability. Preserve recovery of the current turn
  and its pending decisions.
- Within those priorities, choose the easiest high-value outcome that can
  ship on its own. Re-rank after each story, when priorities change and
  periodically during longer work. Defer GitHub sign-in until late.

## Architecture and ownership

Use the existing Runvil crates for inference, plugin loading and execution,
and other services they provide. Write the Assistant's own orchestration in
Rust. **Never use `runvil-engine` or `runvil-harness`**, including through
transitive dependencies. Inspect the resolved dependency graph. All other
repositories are read-only. If Runvil lacks a required capability, record the
blocked user action, the crate and the specific gap in `todo.md` for the owner
to fix. Continue with an independent story. Do not fork, patch or duplicate the
missing service here.

- **Desktop.** Rust and Tauri own startup, the embedded system webview, window
  lifecycle and shutdown. Run Tokio and Axum in process. Axum serves the built
  single-page application to that webview. Use a socket for interactive traffic.
- **Interface.** Build TypeScript, HTML and CSS with Node.js at build time.
  Ship the resulting assets with the app. A user can run it without Node.js,
  a development server or a terminal. The UI owns presentation, focus, drafts
  and disclosure state. Keep one connection owner separate from view rendering.
- **Harness.** Rust owns conversations, context selection and compaction, turn
  execution, permissions, cancellation and authoritative outcomes. Integrate the
  owner's inference implementation through a narrow adapter. Tools execute via
  plugins. Keep provider and plugin details behind those boundaries. Never infer
  that a tool succeeded from a closed socket or a finished animation.

### Strong crate decomposition

Keep crates small and cohesive. Give each crate one responsibility you can
state in a sentence, a narrow public API and tests for the decisions it owns.
Split unrelated responsibilities early, before a server, harness or shared
utility crate becomes a catch-all. Keep details that change together in
private modules. Keep dependencies shallow and acyclic.

Look at `../codex/codex-rs/` for ideas. For example, `app-server-protocol`
defines messages, `app-server-transport` handles connections and `thread-store`
abstracts persistence. Adopt the separation of responsibilities. Choose our
crate boundaries from real Runvil Assistant callers and dependencies. Avoid
reproducing Codex's crate layout or internal machinery wholesale.

Keep the desktop entry point small. Test the server without a window and
the harness without Tauri, Axum or the DOM. When reviewing a boundary, try
changing one policy. A change to how threads are stored should leave the
WebSocket transport and inference adapter untouched.

## Delivery and data

- Bind locally on an OS-assigned loopback port. Open the window only when its
  origin is ready. Restrict navigation and privileges to the intended origin.
  Check Host, reject cross-site requests, verify the exact Origin on WebSocket
  upgrades and require the appropriate content type on writes. Apply the same
  asset and path restrictions in development and release.
- Define wire messages and errors once in Rust. Generate TypeScript definitions,
  check for drift and validate incoming data at runtime. Keep routes thin.
  Use established framing libraries. Distinguish a request being accepted from
  work completing. Identify conversations, turns and tool calls so reconnecting
  can restore state without duplicating actions.
- Bound queues, request deadlines, startup and shutdown. Treat long streams
  separately. Handle lag, disconnect, cancellation, failure and completion
  explicitly. Retry safe operations with bounded jittered backoff that resets
  on useful progress. Coalesce frequent display updates without losing events.
  Propagate cancellation to owned work and await cleanup.
- Constrain file access to approved roots. For file replacement use a private
  temporary file in the same directory, sync and atomically replace, then clean
  up abandoned temporaries. Keep secrets out of UI errors and logs.

## Implementation standards

**Rust.** Use stable Rust, edition 2024 and resolver 3. Share workspace metadata,
dependencies and lints in Cargo manifests. Verify package identity and features
before adding dependencies. Commit lockfiles. Use typed inputs, `Result` for
expected failure and panics only for broken invariants. Restructure ownership
to solve borrowing problems. Keep blocking work and held sync locks off async
waits. Document public items, applicable Errors, Panics and Safety sections,
and runnable examples as doctests.

**TypeScript.** Group by feature. Use `strict`, `noUncheckedIndexedAccess`,
`verbatimModuleSyntax` and `isolatedModules`. Use direct imports, `import type`,
explicit exported return types, discriminated unions and `as const`. Avoid
`any`, enums and application barrels. Treat external data as `unknown` and
validate with a schema. Handle every promise, dispose subscriptions and cancel
obsolete work. Derive view state from one source per fact. Update affected
elements without recreating the transcript or composer.

**HTML and CSS.** Use native semantics first, one main landmark and one h1,
ordered headings, buttons for actions, links for navigation and associated
labels for inputs. Give images dimensions and appropriate alt text. Support
keyboard navigation, visible focus, zoom, reduced motion and light and dark
themes. Meet WCAG 2.2 AA including 4.5 to 1 body text contrast. Use shared CSS
custom properties, cascade layers, low specificity, Grid, Flexbox and intrinsic
sizing. Check narrow windows, long commands and growing transcripts.

## Test and commit

Every commit must deliver **one tested, visible unit of functionality**. Include
its tests and the updated `todo.md`. Exercise the actual user gesture and its
failure path. Test domain rules in isolation, the real Axum listener on port
zero with built assets and a socket client where relevant, and interactions in
the webview. Compare observable results with the reference. Use deterministic
fixtures for inference and plugins. Keep test data separate from user data.

Before committing, run `cargo fmt --all --check`,
`cargo clippy --workspace --all-targets --all-features -- -D warnings`,
`cargo test --locked --workspace --all-features`, and the UI type check
(`tsc --noEmit`), lint, build and applicable interaction tests. Report what
passed and any gaps. Keep unfinished or unverified work uncommitted.

Work on the current branch. Never create topical branches or merge commits.
Integrate by fast-forward only. Stop on divergence. Rebase or squash requires
explicit authorization.

### Two live Gemma BF16 turns before every commit

**Before every commit, the main context runs at least two real user turns
through the integrated desktop harness** with the local Runvil model
`unsloth/unsloth/gemma-4-26B-A4B-it-GGUF` (BF16). Count separate submitted prompts
with observed outcomes. Multiple tool calls or inference requests within
one turn still count as one. Run the pair once per candidate commit across
the team. Keep CI and the regular regression suites on fixtures.

Choose two short scenarios relevant to the change. Prefer one ordinary
tool call and one denial or recovery. For example, from the repository root
after building the current desktop binary, run

```powershell
node --test-name-pattern='^(grepCheck|recoverRead) with ' ui/test/live.mjs unsloth/unsloth/gemma-4-26B-A4B-it-GGUF --select
```

Use `--select` to choose the exact model in the disposable test window.
Leave the user's global Runvil settings alone. Confirm both scenarios
ran and the exact selector matched in the UI and
each outgoing request. Use disposable files and approve only expected
operations. Inspect arguments, approvals, execution, tool results and the
final response for harness bugs. Reproduce suspected defects with a
deterministic fixture. Avoid grading the model or running the full live
suite routinely. Record both outcomes briefly in `todo.md`. If the local
model is unavailable or mismatched, record the blocker and hold the commit.
Never substitute a different provider, model or fixture for these turns.

## Continuous delivery and review

### Report every commit in this chat

Immediately after each commit, the main context posts a two- or
three-sentence update in this chat, including during scheduled work.
Identify the commit by its short SHA. Explain what changed, why the
user needed it, and what they can now see or do differently. For
architecture work, name the behavior it enables and say plainly if
there is no visible change yet. Distinguish what was tested locally
from what is available in a released build. Report each commit
individually without waiting for a batch, a heartbeat or CI.

### Rolling GitHub Actions checks

Start GitHub Actions with the first runnable story. Push each locally tested
commit to the current branch and immediately start the next user story.
**Never wait for GitHub Actions.** A run being queued, running or awaiting
a retry must never delay local work, testing, committing or the next push.
Keep multiple runs in flight. Preserve the local checks above.

Track every pushed commit by SHA, even after newer pushes. Check for
completed runs and new reviews, comments and replies on existing pull
requests in the background between local changes. If there is no PR,
follow the push workflow directly. Keep pending SHAs, unresolved failures
and feedback in `todo.md` so monitoring resumes after a handoff.

Triage each failed run as soon as it finishes. Read its logs, check the
failure against the current branch, reproduce it locally where possible,
test the fix and push it promptly. Retry a transient runner failure when
appropriate. Keep developing while the fix or retry runs. Verify the
result for the exact SHA and clear the pending item only after confirming
success or recording the later commit that resolved it.

Immediately after the first commit adding a Rust crate, run `cargo vibelight`
from this root, then follow `../vibelight/tools/vibelight.md` on its generated
index. Repeat both steps every 50 commits from that first crate commit
(offsets 0, 50, 100, …). Use Git history to check the count after resuming.
Track the last reviewed commit and next due point in `todo.md`. Commit
`vibelight.toml` and the generated ignore rules. Keep generated outlines
and reports local. Verify findings against callers and tests before acting.

The design sources in the parent workspace are
`../tools-public/rulebooks/api-design-rulebook.md`,
`../tools-public/rulebooks/spa-server-rulebook.md`
and the Rust, TypeScript and HTML/CSS rulebooks in `../tools-public/rulebooks/`.
