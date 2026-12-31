# Autonomous delivery

Use this procedure only during authorized autonomous implementation. On startup, after compaction, at each handoff and on scheduled refresh, read the root and applicable local `AGENTS.md` files, the API design rulebook and `TODO.md`. Reconcile them with the latest user direction, branch, recent commits, working tree and worker assignments. A refresh never resumes paused work or expands authorization.

Before choosing work, state the next user action and its expected result. Use `WORKFLOWS.md` for ideas and check relevant `GAPS.md` entries against the pinned public API. A blocked slice must not stall independent work. Record one active outcome, acceptance criteria, verified state, next action and ranked alternatives in `TODO.md`. Refresh it when evidence changes and before compaction. Keep it near 1,000 tokens and under 2,000. Omit run counts, commit IDs and machine paths.

Workers write implementation and tests. The coordinator owns shared tracking, integration, review, combined verification and delivery. If workers are unavailable, report the constraint rather than silently changing roles.

## Three parallel subagents

**The main context orchestrates three subagents on concrete independent work.** Use implementation, verification, or the next approved feature where work separates naturally. Avoid speculative work merely to occupy a worker. Each works in its own detached worktree beside this checkout. The table lists typical focus areas only: subagents are not locked to them and can take any non-overlapping work. **Never assign overlapping files or shared root entry points** so workers do not step on each other's changes.

| Subagent | Worktree | Example focus area |
| --- | --- | --- |
| **Threads** | `../runvil-assistant-1` | Thread lifetime, server/protocol boundaries and integration tests (`crates/assistant-threads`, `crates/assistant-server`) |
| **Agent loop** | `../runvil-assistant-2` | Agent loop, inference, journals and plugin behavior (`crates/assistant-chat`, `crates/assistant-inference`, `crates/assistant-plugins`) |
| **Desktop** | `../runvil-assistant-3` | Portable client areas (`ui/src/<area>/`, `ui/unit/<area>/`, `ui/test/<area>/`) |

### Partitioning work across crates and UI areas

Both `crates/` and `ui/` are organized into self-contained slices, each with its own local `AGENTS.md` defining responsibility, exclusions and constraints:

- **Backend slices (`crates/<crate>/`):** Assign whole crates per worker whenever possible. Keep the host headless and separate from client-device shells (`crates/AGENTS.md`).
- **UI slices (`ui/{src,unit,test}/<area>/`):** `ui/` splits cleanly into eight areas - `transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/` and `transcript/` - mirrored across `ui/src/<area>/`, `ui/unit/<area>/` and `ui/test/<area>/` (plus `ui/test/live/` and `ui/test/container/`). Multiple UI workers can run simultaneously without collision when each worker is assigned exclusive areas (for example, Worker 1 owns `ui/{src,unit,test}/files/` while Worker 2 owns `ui/{src,unit,test}/models/`).
- **Shared UI roots and cross-area seams require explicit single-owner reservation:** Only `ui/src/index.html`, `ui/src/app.ts`, single-file `ui/src/app.css`, generated `ui/src/protocol.ts`, and root test harnesses (`ui/unit/{load-source,check-scope}.mjs`, cross-area fakes in `ui/unit/`, and `ui/test/{run,desktop,smoke.test}.mjs`) sit at directory roots. In addition, `ui/src/transport/socket-events.ts` locks exhaustively to `protocol.ts` (reserve it with protocol changes), and `ui/src/composer/composer-files.ts` wires `composer/` and `files/` together while `ui/src/models/model-controls.ts` coordinates model, plugin, and MCP controls within `models/`. Assign at most **one** worker at a time to touch `index.html`, `app.ts`, `app.css`, `protocol.ts`, `composer-files.ts` or cross-area fakes (or have workers expose slice functions in their assigned `<area>/` directory and let the coordinator wire `app.ts`, `app.css` or `index.html`).
- **Require local `AGENTS.md` discovery:** In every worker prompt, name the owned crate or `<area>/` directories and instruct the worker to read the root, family (`crates/AGENTS.md` or `ui/AGENTS.md`, `ui/src/AGENTS.md`, `ui/unit/AGENTS.md`, `ui/test/AGENTS.md`), and slice `AGENTS.md` files before designing or editing code.

1. Check the live roster, assignments, worktree heads, and diffs against `TODO.md` at startup, after compaction, whenever a worker finishes or blocks, and when checking back on scheduled or long runs. Replace missing workers and assign idle workers useful independent work when available. Record capacity blockers and retry when slots open.
2. Set the story, acceptance criteria, shared contracts, exclusive crate/area ownership (including who, if anyone, owns `index.html`, `app.ts`, `app.css` or `protocol.ts`), and focused checks (`npm run test:unit --prefix ui`, `npm test --prefix ui -- <suite-or-area>`, or `cargo test -p <crate>`) per worker. Use independent tests, fresh-reader reviews, diagnosis, or prep for the next story when the active change cannot split three ways.
3. Workers coordinate interfaces directly, flag scope changes to the main context, leave edits in their assigned worktree, and report changed paths, checks, and risks. Only the main context stages, commits, pushes, or updates shared tracking files.
4. The main context reviews diffs against slice `AGENTS.md` boundaries (including client-shell versus headless-host separation), integrates assigned changes, serializes native Windows WebView2 runs so focus never collides, runs combined checks and live diagnostics, then commits, pushes, and syncs all three worktrees to each tested commit while preserving in-flight changes.

## Story cadence

After architectural prerequisites, **land two UI features for every one agent-loop feature** while progressing toward the agreed product outcomes. When an agent-loop feature gates UI work (or vice versa), deliver the dependency first and count it toward that balance. Track delivered feature balance and the ranked feature backlog in `TODO.md`. Choose the easiest high-value standalone outcome and re-rank after each story.

## Test, commit, and CI

Each feature commit delivers one tested user outcome. For a necessary prerequisite, state which outcome it enables. Update `TODO.md` with each delivery. Exercise both the user gesture and its failure path across domain tests, the real Axum listener on port zero with built assets and socket client where relevant, and webview interactions, using deterministic fixtures and isolated test data.

Verification follows the changed behavior. Documentation-only commits require content and diff checks. Rust changes require formatting and focused owning-crate tests. UI changes require type/lint checks, unit tests, and relevant real-window interaction tests. Protocol changes require generated-type drift checks and real-listener coverage. At integrated feature milestones run:

- `cargo fmt --all --check`
- `cargo clippy --locked --workspace --all-targets --all-features -- -D warnings`
- `cargo test --locked --workspace --all-features`
- `npm run check` and `npm run test:unit` in `ui/`, plus relevant desktop interaction checks
- Inspect the resolved dependency graph after dependency changes for prohibited packages

Run two real user turns through the integrated desktop harness for changes affecting inference, tools, consent, or their integration, using the configured local model in `README.md` and `ASSISTANT_TEST_HIDDEN=1`. Include an ordinary call and a denial or recovery, inspect actual requests and outcomes, and reproduce defects with focused fixtures. If that model is unavailable, record the blocker for the affected feature and continue independent work. Keep that feature uncommitted until its required verification completes. Reuse successful checks until new changes or failures justify repeating them.

Work on the current branch (**master**). Never create topical branches or merge commits. Integrate by fast-forward only; stop on divergence. Rebase or squash requires explicit authorization. Keep unfinished or unverified implementation uncommitted.

### Commit reports, rolling CI, and VibeLight

- **Chat report:** immediately after each commit, post two or three sentences naming its short SHA, what changed, why it was needed, what the user can now see or do differently (or that user-visible behavior stays unchanged until a follow-up slice wires it up), and local verification versus released builds. Report each commit individually without waiting for CI.
- **Rolling CI:** push each locally tested commit immediately and start the next story. **Never wait for GitHub Actions.** Track pending pushes and any PR reviews, comments, or replies in the background, triage failures from logs promptly, reproduce locally when possible, and clear items only after verifying the fix or exact SHA.
- **VibeLight:** every 50 commits from the first Rust crate commit (tracked via git history), run `cargo vibelight` from the repository root and follow `../vibelight/tools/vibelight.md` on the generated index. Keep generated outlines and reports local and verify findings against callers and tests before acting.
