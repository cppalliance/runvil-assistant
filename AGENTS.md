# Runvil Assistant

- Keep all code inside top-level directories named `crates/` or `crates-<family>/`.
- Keep local checks aligned with CI: if it passes locally, it should pass remotely.
- Fix warnings and surplus output at the source so tool output stays quiet and cheap.
- Never commit plan files or scratch logs to the repository.
- Every crate has an `AGENTS.md` starting with `# <crate-name>` and one short paragraph (under 80 words) in plain, short sentences without chained clauses: one sentence stating its single responsibility, one stating what it refuses to own or depend on, and up to two on its most surprising constraints. Omit lists of files, types, tools, Packs, and dependencies, and do not repeat root rules. If a crate's responsibility does not fit in one sentence, split the crate.
- Every top-level aggregate directory (`crates/` and `crates-<family>/`) has an `AGENTS.md` starting with `# <Family>` and one short paragraph (under 80 words): what its crates have in common, what belongs there, what stays out, and why. Follow with family-wide rules that apply to every crate below it. Skip nested `crates/` grouping folders whose parent already covers them. Omit lists of crates, files, types, and dependencies, and do not repeat root rules.
- A line stays in any `AGENTS.md` only if it is non-obvious (not clear from code, types, or manifests), stale-proof (names no files, symbols, counts, or dependency lists), at the right level (applies to everything below it without repeating an ancestor), and actionable (prevents a real mistake or changes an edit decision). Rewrite a critical rule without the names if it fails only stale-proof; otherwise move detailed behavior to code comments or docs.


---

**Read and apply [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md) before design or implementation and during every scheduled context refresh.** It governs every interface, including Rust, plugins, protocols, build tools, and UI interactions.

This is the permanent design document. **Never edit it during project work.** Keep changing priorities, active work, blockers, and handoffs in `todo.md`. The linked API design rulebook is the canonical source. Follow its caller-first design and fresh-reader review process.

## Where to look

- [design/architecture.md](design/architecture.md) gives the architecture guidance for implementing in-scope features in Runvil Assistant using Runvil crates.
- [design/references.md](design/references.md) holds the external Codex and ChatGPT Learn reference links.
- [design/AGENTS.md](design/AGENTS.md) sets design-directory scope: **ignore `design/reserve/`** when choosing features or making architecture decisions.
- Local read-only Codex clone: `../codex` (`codex-rs/core` for orchestration, `codex-rs/app-server` for session lifetimes, `codex-rs/app-server-protocol` for messages and events, and `codex-rs/app-server/tests/suite/v2` for integration tests).
- Local read-only Runvil engine reference for progressive tool discovery: `../runvil-core/crates-engine/runvil-engine/` (paired with Codex's `codex-rs/core/src/mcp_tool_exposure.rs`).
- Parent rulebooks in `../tools-public/rulebooks/`: `api-design-rulebook.md`, `spa-server-rulebook.md`, and the Rust, TypeScript, and HTML/CSS rulebooks.

## Core specification and hard boundaries

**Use Codex as a guide to responsibilities and useful interactions. Build what works within Assistant and the available Runvil services.** Before introducing a boundary, inspect existing Assistant code, public Runvil APIs, and the relevant Codex implementation. Start from the smallest existing solution that serves the user action. Record the relevant source and necessary differences, then stop researching when the implementation question is answered. Reuse compatible names and ownership shapes, with fields justified by actual callers.

- **Independent implementation:** implement the chosen responsibilities and behavior independently in Rust. Never depend on Codex crates, vendor Codex code, or require a Codex checkout to build, test, or run. Explain necessary differences with a concrete user or Runvil constraint and a test for the outcome.
- **Runvil dependencies:** use Runvil crates for inference, plugin loading and execution, and supporting services. **Never use `runvil-engine` or `runvil-harness`**, including transitively (`runvil-engine-types` is a separate package). Inspect the resolved dependency graph. All other repositories are read-only. Record upstream shortcomings in [runvil-gaps.md](runvil-gaps.md) under the rule below.
- **Provider agnostic:** derive available behavior from the selected provider's capabilities via Runvil's abstractions. Keep provider-specific auth, wire formats, and model assumptions out of the shared harness and UI.
- **Out of scope:** Dots (including ChatGPT Dots), ChatGPT Spaces, Pets, Codex Micro, Codex Skydive, and Sites. Skip them even when they appear in a reference.

### Plugin ownership

**Plugins are decentralized and self-contained. Each Plugin owns its behavior, permission policy, and enforcement. The Host provides generic mechanisms for integration and consent, independent of any Plugin's specifics.**

If you find yourself writing code specific to a particular plugin, stop and re-evaluate. Apply this rule to Assistant's Host integration. Record missing upstream capabilities in [runvil-gaps.md](runvil-gaps.md) and move to another unblocked feature.

### Runvil shortcomings and feature priority

The current cleanup is complete when an unfamiliar plugin can expose tools, request consent, report progress, and return results through the generic integration without a plugin-specific Host branch. Verify that outcome, finish the story, and move to UI delivery.

Keep Allow once, Deny, and cancellation working through the generic consent flow. The temporary **Disable approvals until restart** choice approves pending and subsequent requests across the process, is visibly indicated, and resets on every launch. Store the setting only in memory. Never invest in scaffolding for remembering plugin permissions between launches. Mark the temporary policy in code. Plugins determine which operations request consent and enforce the response. Loss of an enabled reviewer denies its pending request.

**Never build scaffolding, fallback mechanisms, duplicate services, or substantial architecture in Assistant to compensate for a shortcoming in Runvil Core, Host, or a plugin.** When implementation friction would require such a workaround beyond the Codex design specification, stop that feature's blocked portion. Record the user-visible action, affected crate or API, concrete evidence, and capability needed in [runvil-gaps.md](runvil-gaps.md). Leave the upstream fix to the owner and move directly to another unblocked feature. Do not wait for the gap to be fixed or expand Assistant's responsibilities to work around it.

**Implement broadly. Prioritize major user-visible features and controls in the window.** Architectural cleanup should simplify delivery of those features. Minor details and speculative infrastructure must not displace broad feature coverage. Keep `todo.md` focused on the active story and next unblocked work, with links to relevant sidecar entries.

### Conversation lifecycle

See `design/architecture.md` for full details. Preserve these invariants:

- A **thread** is the durable conversation owned by Rust independently of any window or socket. A **turn** is one unit of user-initiated work containing ordered, typed **items** (messages, tool calls, approval requests, diffs) with stable identities across streaming, cancellation, and resume.
- Speak a bidirectional protocol over the WebSocket: Rust emits start, incremental, and completion updates plus decision requests; the UI renders them and sends user actions. Tool execution stays in Rust.
- Disconnect and explicit Stop are distinct. Reconnect restores the current turn, unfinished items, and pending approvals with their original identities. Never resubmit a prompt, replay a decision, or re-execute a tool just to rebuild the UI.
- Route plugin permission requests through generic consent callbacks. Plugins own permission policy and enforcement. Discovery does not imply consent.

### Codex desktop reference

For in-scope features, consult the installed Codex app for interaction guidance and build a coherent Runvil interface. Prioritize complete, usable interactions before fine visual polish. When in doubt, inspect the Windows Codex bundle under `C:\Program Files\WindowsApps` (`resources\webview.asar` for HTML, CSS, JS, labels, icons, and fonts; `resources\app.asar` for desktop behavior; chunk names change across builds).

- Start from the visible control: record what you expect it to do, exercise it before, during, and after (including cancel, recovery, and return), and choose the smallest complete interaction appropriate to Assistant. Fine spacing and animation work follows functional delivery.
- Compare side by side at matching window size, scale, zoom, theme, and data state across hover, focus, shortcuts, selection, scrolling, disclosure, persistence, and recovery. A screenshot alone cannot establish behavior.
- Distinguish observation, bundle evidence, and inference. If an element's purpose remains unclear, skip it, note it in `todo.md` if relevant, and move on rather than inventing a substitute.

### Caller's perspective in the UI

- Treat every control as an operation whose label, placement, enabled state, and default convey what it accepts. Opening the app should reach the composer with no manual setup.
- Give each decision one owner across clicks, keyboard shortcuts, and menus. Follow drafts and selections across actions to eliminate avoidable retyping or lost context.
- Before inspecting code, write down observable questions (such as which commands already ran if a turn stops), then verify what the UI communicates against real events and tests. Keep private reasoning out of the transcript.
- For discrepancies, document the exact gesture and state beside Codex's result, locate the responsible code, add a reproducing test, and fix the cause once for all affected paths.

## Architecture and crate ownership

- **Desktop:** Rust and Tauri own startup, the embedded system webview, window lifecycle, and shutdown. Tokio and Axum run in process; Axum serves the built SPA to the webview and handles interactive socket traffic.
- **Interface:** build TypeScript, HTML, and CSS with Node.js at build time and ship the resulting assets so users need no Node.js, dev server, or terminal. Keep one connection owner separate from view rendering.
- **Harness:** Rust owns conversations, context selection and compaction, turn execution, generic consent, cancellation, and authoritative outcomes behind narrow inference and plugin adapters. Never infer tool success from a closed socket or finished animation.
- **Crate decomposition:** keep crates small, cohesive, and acyclic, with one clear responsibility, narrow public API, and focused tests (use `../codex/codex-rs/` for separation ideas without copying its layout wholesale). Test the server without a window and the harness without Tauri, Axum, or the DOM.

## Delivery, security, and standards

- Bind locally on an OS-assigned loopback port, open the window only when ready, and restrict navigation and privileges to the intended origin. Check Host, reject cross-site requests, verify exact Origin on WebSocket upgrades, require appropriate content types on writes, and apply the same asset and path restrictions in dev and release.
- Define wire messages and errors once in Rust, generate TypeScript definitions, check for drift, and validate untrusted inputs at runtime. Distinguish request acceptance from work completion, and preserve identities so reconnect never duplicates actions.
- Bound queues, deadlines, startup, and shutdown; handle lag, disconnect, cancellation, failure, and completion explicitly; retry safe operations with bounded jittered backoff that resets on progress; propagate cancellation and await cleanup.
- Constrain file access to approved roots. Replace files via a private same-directory temporary file with sync, atomic replace, and cleanup of abandoned temporaries. Keep secrets out of UI errors and logs.
- Follow the workspace `Cargo.toml` settings and lints, keep blocking work and held sync locks off async waits, and follow the Rust, TypeScript, and HTML/CSS rulebooks in `../tools-public/rulebooks/`.

## Start here, including after compaction

1. Read the API design rulebook, this file, and `todo.md`. The scheduled 60-minute refresh reads the rulebook, `CONTINUITY.md`, and current `todo.md`; re-read this file after compaction or changes. Check the latest user direction, current branch, working tree, and recent commits. Respect work in progress and pauses for discussion.
2. Name the **one thing the user should be able to do next**, trace the action and expected result before opening implementation files, and pick the smallest complete change across UI, Rust, and tests.
3. Update `todo.md` when the story, evidence, or next action changes, before handoff or compaction, and with each commit. Keep `todo.md` timeless (no commit IDs, run counts, or workstation paths), near 1,000 tokens (hard limit 2,000), containing one active story, acceptance criteria, last verified state, next action, blockers/decisions, and a short ranked backlog.

## Three parallel subagents

**The main context orchestrates three subagents on concrete independent work.** Use implementation, verification, or the next approved feature where work separates naturally. Avoid speculative work merely to occupy a worker. Each works in its own detached worktree beside this checkout. The table lists typical focus areas only: subagents are not locked to them and can take any non-overlapping work. **Never assign overlapping files** so workers do not step on each other's changes.

| Subagent | Worktree | Example focus area |
| --- | --- | --- |
| `threads` | `../runvil-assistant-1` | Thread lifetime, recovery and integration tests |
| `agent_loop` | `../runvil-assistant-2` | Agent loop, inference and plugin behavior |
| `desktop` | `../runvil-assistant-3` | Webview interactions and Codex UI parity |

1. Check the live roster, assignments, worktree heads, and diffs against `todo.md` at startup, after compaction, whenever a worker finishes or blocks, and when checking back on scheduled or long runs. Replace missing workers and assign idle workers useful independent work when available. Record capacity blockers and retry when slots open.
2. Set the story, acceptance criteria, shared contracts, exclusive file ownership, and focused checks per worker. Use independent tests, diagnosis, or prep for the next story when the active change cannot split three ways.
3. Workers coordinate interfaces directly, flag scope changes to the main context, leave edits in their assigned worktree, and report changed paths, checks, and risks. Only the main context stages, commits, pushes, or updates shared tracking files.
4. The main context reviews diffs, integrates assigned changes, runs combined checks, desktop tests, and live diagnostics, then commits, pushes, and syncs all three worktrees to each tested commit while preserving in-flight changes.

## Story cadence

After architectural prerequisites, **land two UI features for every one agent-loop feature** while progressing toward the agreed product outcomes. When an agent-loop feature gates UI work (or vice versa), deliver the dependency first and count it toward that balance. Track delivered feature balance and the ranked feature backlog in `todo.md`. Choose the easiest high-value standalone outcome and re-rank after each story.

## Test, commit, and CI

Every commit delivers **one tested, visible unit of functionality**, including its tests and updated `todo.md`. Exercise both the user gesture and its failure path across domain tests, the real Axum listener on port zero with built assets and socket client where relevant, and webview interactions, using deterministic fixtures and isolated test data.

Verification follows the changed behavior. Documentation-only commits require content and diff checks. Rust changes require formatting and focused owning-crate tests. UI changes require type/lint checks, unit tests, and relevant real-window interaction tests. Protocol changes require generated-type drift checks and real-listener coverage. At integrated feature milestones run:

- `cargo fmt --all --check`
- `cargo clippy --locked --workspace --all-targets --all-features -- -D warnings`
- `cargo test --locked --workspace --all-features`
- `npm run check` and `npm run test:unit` in `ui/`, plus relevant desktop interaction checks
- Inspect the resolved dependency graph after dependency changes for prohibited packages

Run two real user turns through the integrated desktop harness for changes affecting inference, tools, consent, or their integration, using the configured local model in `README.md` and `ASSISTANT_TEST_HIDDEN=1`. Include an ordinary call and a denial or recovery, inspect actual requests and outcomes, and reproduce defects with focused fixtures. If that model is unavailable, record the blocker for the affected feature and continue independent work. Keep that feature uncommitted until its required verification completes. Reuse successful checks until new changes or failures justify repeating them.

Work on the current branch (`master`). Never create topical branches or merge commits. Integrate by fast-forward only; stop on divergence. Rebase or squash requires explicit authorization. Keep unfinished or unverified implementation uncommitted.

### Commit reports, rolling CI, and VibeLight

- **Chat report:** immediately after each commit, post two or three sentences naming its short SHA, what changed, why it was needed, what the user can now see or do differently (or that architecture work has no visible change yet), and local verification versus released builds. Report each commit individually without waiting for CI.
- **Rolling CI:** push each locally tested commit immediately and start the next story. **Never wait for GitHub Actions.** Track pending pushes and any PR reviews, comments, or replies in the background, triage failures from logs promptly, reproduce locally when possible, and clear items only after verifying the fix or exact SHA.
- **VibeLight:** every 50 commits from the first Rust crate commit (tracked via git history), run `cargo vibelight` from the repository root and follow `../vibelight/tools/vibelight.md` on the generated index. Keep generated outlines and reports local and verify findings against callers and tests before acting.
