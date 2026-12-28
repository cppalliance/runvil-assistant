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

This is the permanent design document. **Never edit it during project work.** Keep changing priorities, active work, blockers, and handoffs in `todo.md`. The rules above are copied verbatim from `api-design-rulebook.md` and apply to **every interface** in Rust, TypeScript, plugins, protocols, build tools, and the GUI.

## Where to look

- [design/architecture.md](design/architecture.md) gives the architecture guidance for implementing in-scope features in Runvil Assistant using Runvil crates.
- [design/references.md](design/references.md) holds the external Codex and ChatGPT Learn reference links.
- [design/AGENTS.md](design/AGENTS.md) sets design-directory scope: **ignore `design/reserve/`** when choosing features or making architecture decisions.
- Local read-only Codex clone: `../codex` (`codex-rs/core` for orchestration, `codex-rs/app-server` for session lifetimes, `codex-rs/app-server-protocol` for messages and events, and `codex-rs/app-server/tests/suite/v2` for integration tests).
- Local read-only Runvil engine reference for progressive tool discovery: `../runvil-core/crates-engine/runvil-engine/` (paired with Codex's `codex-rs/core/src/mcp_tool_exposure.rs`).
- Parent rulebooks in `../tools-public/rulebooks/`: `api-design-rulebook.md`, `spa-server-rulebook.md`, and the Rust, TypeScript, and HTML/CSS rulebooks.

## Core specification and hard boundaries

**Codex is the architectural, behavioral, and visual specification. Runvil provides the underlying services.** Check new or changed boundaries against `design/architecture.md` and Codex before building on them.

- **Independent implementation:** reproduce Codex's responsibilities, state transitions, and observable behavior independently in Rust. Never depend on Codex crates, vendor Codex code, or require a Codex checkout to build, test, or run. Explain necessary differences with a concrete user or Runvil constraint and a test for the outcome.
- **Runvil dependencies:** use Runvil crates for inference, plugin loading and execution, and supporting services. **Never use `runvil-engine` or `runvil-harness`**, including transitively (`runvil-engine-types` is a separate package). Inspect the resolved dependency graph. All other repositories are read-only. Record upstream shortcomings in [runvil-gaps.md](runvil-gaps.md) under the rule below.
- **Provider agnostic:** derive available behavior from the selected provider's capabilities via Runvil's abstractions. Keep provider-specific auth, wire formats, and model assumptions out of the shared harness and UI.
- **Out of scope:** Dots (including ChatGPT Dots), ChatGPT Spaces, Pets, Codex Micro, Codex Skydive, and Sites. Skip them even when they appear in a reference.

### Plugin ownership

**Plugins are decentralized and self-contained. Each Plugin owns its behavior, permission policy, and enforcement. The Host provides generic mechanisms for integration and consent, independent of any Plugin's specifics.**

If you find yourself writing code specific to a particular plugin, stop and re-evaluate. Apply this rule to Assistant's Host integration. Record missing upstream capabilities in [runvil-gaps.md](runvil-gaps.md) and move to another unblocked feature.

### Runvil shortcomings and feature priority

**Never build scaffolding, fallback mechanisms, duplicate services, or substantial architecture in Assistant to compensate for a shortcoming in Runvil Core, Host, or a plugin.** When implementation friction would require such a workaround beyond the Codex design specification, stop that feature's blocked portion. Record the user-visible action, affected crate or API, concrete evidence, and capability needed in [runvil-gaps.md](runvil-gaps.md). Leave the upstream fix to the owner and move directly to another unblocked feature. Do not wait for the gap to be fixed or expand Assistant's responsibilities to work around it.

**Implement broadly. Prioritize major user-visible features and controls in the window.** Architectural cleanup should simplify delivery of those features. Minor details and speculative infrastructure must not displace broad feature coverage. Keep `todo.md` focused on the active story and next unblocked work, with links to relevant sidecar entries.

### Conversation lifecycle

See `design/architecture.md` for full details. Preserve these invariants:

- A **thread** is the durable conversation owned by Rust independently of any window or socket. A **turn** is one unit of user-initiated work containing ordered, typed **items** (messages, tool calls, approval requests, diffs) with stable identities across streaming, cancellation, and resume.
- Speak a bidirectional protocol over the WebSocket: Rust emits start, incremental, and completion updates plus decision requests; the UI renders them and sends user actions. Tool execution stays in Rust.
- Disconnect and explicit Stop are distinct. Reconnect restores the current turn, unfinished items, and pending approvals with their original identities. Never resubmit a prompt, replay a decision, or re-execute a tool just to rebuild the UI.
- Check permissions before dispatching any MCP or plugin tool call. Progressive tool discovery grants no permission.

### Codex desktop parity

For in-scope features, match the working Codex desktop app's look and behavior while keeping Runvil branding. When in doubt, inspect the Windows Codex bundle under `C:\Program Files\WindowsApps` (`resources\webview.asar` for HTML, CSS, JS, labels, icons, and fonts; `resources\app.asar` for desktop behavior; chunk names change across builds).

- Start from the visible control: record what you expect it to do, exercise it before, during, and after (including cancel, recovery, and return), and match exact glyphs, fonts, sizing, spacing, colors, wording, and animation timing.
- Compare side by side at matching window size, scale, zoom, theme, and data state across hover, focus, shortcuts, selection, scrolling, disclosure, persistence, and recovery. A screenshot alone cannot establish parity.
- Distinguish observation, bundle evidence, and inference. If an element's purpose remains unclear, skip it, note it in `todo.md` if relevant, and move on rather than inventing a substitute.

### Caller's perspective in the UI

- Treat every control as an operation whose label, placement, enabled state, and default convey what it accepts. Opening the app should reach the composer with no manual setup.
- Give each decision one owner across clicks, keyboard shortcuts, and menus. Follow drafts and selections across actions to eliminate avoidable retyping or lost context.
- Before inspecting code, write down observable questions (such as which commands already ran if a turn stops), then verify what the UI communicates against real events and tests. Keep private reasoning out of the transcript.
- For discrepancies, document the exact gesture and state beside Codex's result, locate the responsible code, add a reproducing test, and fix the cause once for all affected paths.

## Architecture and crate ownership

- **Desktop:** Rust and Tauri own startup, the embedded system webview, window lifecycle, and shutdown. Tokio and Axum run in process; Axum serves the built SPA to the webview and handles interactive socket traffic.
- **Interface:** build TypeScript, HTML, and CSS with Node.js at build time and ship the resulting assets so users need no Node.js, dev server, or terminal. Keep one connection owner separate from view rendering.
- **Harness:** Rust owns conversations, context selection and compaction, turn execution, permissions, cancellation, and authoritative outcomes behind narrow inference and plugin adapters. Never infer tool success from a closed socket or finished animation.
- **Crate decomposition:** keep crates small, cohesive, and acyclic, with one clear responsibility, narrow public API, and focused tests (use `../codex/codex-rs/` for separation ideas without copying its layout wholesale). Test the server without a window and the harness without Tauri, Axum, or the DOM.

## Delivery, security, and standards

- Bind locally on an OS-assigned loopback port, open the window only when ready, and restrict navigation and privileges to the intended origin. Check Host, reject cross-site requests, verify exact Origin on WebSocket upgrades, require appropriate content types on writes, and apply the same asset and path restrictions in dev and release.
- Define wire messages and errors once in Rust, generate TypeScript definitions, check for drift, and validate untrusted inputs at runtime. Distinguish request acceptance from work completion, and preserve identities so reconnect never duplicates actions.
- Bound queues, deadlines, startup, and shutdown; handle lag, disconnect, cancellation, failure, and completion explicitly; retry safe operations with bounded jittered backoff that resets on progress; propagate cancellation and await cleanup.
- Constrain file access to approved roots. Replace files via a private same-directory temporary file with sync, atomic replace, and cleanup of abandoned temporaries. Keep secrets out of UI errors and logs.
- Follow the workspace `Cargo.toml` settings and lints, keep blocking work and held sync locks off async waits, and follow the Rust, TypeScript, and HTML/CSS rulebooks in `../tools-public/rulebooks/`.

## Start here, including after compaction

1. Read this file and `todo.md`. Check the latest user direction, current branch, working tree, and recent commits. Respect work in progress and pauses for discussion.
2. Name the **one thing the user should be able to do next**, trace the action and expected result before opening implementation files, and pick the smallest complete change across UI, Rust, and tests.
3. Update `todo.md` when the story, evidence, or next action changes, before handoff or compaction, and with each commit. Keep `todo.md` timeless (no commit IDs, run counts, or workstation paths), near 1,000 tokens (hard limit 2,000), containing one active story, acceptance criteria, last verified state, next action, blockers/decisions, and a short ranked backlog.

## Three parallel subagents

**The main context orchestrates. Strive to keep all three subagents busy concurrently throughout active development.** Each works in its own detached worktree beside this checkout. The table lists typical focus areas only: subagents are not locked to them and can take any non-overlapping work. **Never assign overlapping files** so workers do not step on each other's changes.

| Subagent | Worktree | Example focus area |
| --- | --- | --- |
| `threads` | `../runvil-assistant-1` | Thread lifetime, recovery and integration tests |
| `agent_loop` | `../runvil-assistant-2` | Agent loop, inference and plugin behavior |
| `desktop` | `../runvil-assistant-3` | Webview interactions and Codex UI parity |

1. Check the live roster, assignments, worktree heads, and diffs against `todo.md` at startup, after compaction, whenever a worker finishes or blocks, and when checking back on scheduled or long runs. Replace missing workers and keep idle ones assigned. Record capacity blockers and retry when slots open.
2. Set the story, acceptance criteria, shared contracts, exclusive file ownership, and focused checks per worker. Use independent tests, diagnosis, or prep for the next story when the active change cannot split three ways.
3. Workers coordinate interfaces directly, flag scope changes to the main context, leave edits in their assigned worktree, and report changed paths, checks, and risks. Only the main context stages, commits, pushes, or updates shared tracking files.
4. The main context reviews diffs, integrates assigned changes, runs combined checks, desktop tests, and live diagnostics, then commits, pushes, and syncs all three worktrees to each tested commit while preserving in-flight changes.

## Story cadence

After architectural prerequisites, **land two UI features for every one agent-loop feature** while progressing toward Codex parity. When an agent-loop feature gates UI work (or vice versa), deliver the dependency first and count it toward that balance. Track delivered feature balance and the ranked feature backlog in `todo.md`. Choose the easiest high-value standalone outcome and re-rank after each story.

## Test, commit, and CI

Every commit delivers **one tested, visible unit of functionality**, including its tests and updated `todo.md`. Exercise both the user gesture and its failure path across domain tests, the real Axum listener on port zero with built assets and socket client where relevant, and webview interactions, using deterministic fixtures and isolated test data.

Before committing, run:

- `cargo fmt --all --check`
- `cargo clippy --workspace --all-targets --all-features -- -D warnings`
- `cargo test --locked --workspace --all-features`
- `npm run check` and `npm run test:unit` in `ui/`, plus applicable desktop build/interaction tests (bundling runs via `ui/build.mjs` inside `crates/assistant-server/build.rs`)

Work on the current branch (`master`). Never create topical branches or merge commits. Integrate by fast-forward only; stop on divergence. Rebase or squash requires explicit authorization. Keep unfinished or unverified work uncommitted.

### Live local-model gate before every commit

**Before every commit, the main context runs at least two real user turns through the integrated desktop harness** on the configured local Runvil test model (see `README.md` for the exact selector and command, and use `ASSISTANT_TEST_HIDDEN=1` to avoid stealing focus). Count separate submitted prompts with observed outcomes; multiple tool calls in one turn still count as one. Prefer one ordinary tool call and one denial or recovery using disposable files, leaving global Runvil settings untouched. Verify the selector matched in the UI and each outgoing request, inspect arguments, approvals, execution, results, and final response for harness bugs, and reproduce defects with a deterministic fixture. If the local model is unavailable or mismatched, record the blocker and hold the commit; never substitute another provider, model, or fixture.

### Commit reports, rolling CI, and VibeLight

- **Chat report:** immediately after each commit, post two or three sentences naming its short SHA, what changed, why it was needed, what the user can now see or do differently (or that architecture work has no visible change yet), and local verification versus released builds. Report each commit individually without waiting for CI.
- **Rolling CI:** push each locally tested commit immediately and start the next story. **Never wait for GitHub Actions.** Track pending pushes and any PR reviews, comments, or replies in the background, triage failures from logs promptly, reproduce locally when possible, and clear items only after verifying the fix or exact SHA.
- **VibeLight:** every 50 commits from the first Rust crate commit (tracked via git history), run `cargo vibelight` from the repository root and follow `../vibelight/tools/vibelight.md` on the generated index. Keep generated outlines and reports local and verify findings against callers and tests before acting.
