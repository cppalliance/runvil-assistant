# Runvil Assistant working memory

Read `AGENTS.md`, `design/architecture.md`, and `design/references.md` first (ignore `design/reserve/`). Work on `master` only. External repositories are read-only. Keep this file timeless: do not record commit IDs, run counts, or workstation paths here. Git holds history.

## Architecture baseline

- Use `runvil_host` for model clients, keys, VFS, and plugins, and `runvil_types` for shared types. Never add `runvil-engine` or `runvil-harness` directly or transitively (`runvil-engine-types` is a separate package).
- Keep one process-wide `PluginSet` per installation (local plugins separate from MCP), one `PluginRun` per live conversation, and per-turn selection through `HostResources` and VFS grants. Recheck saved MCP server configuration before dispatch, and keep credentials isolated to the plugin that needs them.
- The composer uses a separate `Glob` scope. Approvals, VFS copies, and model offers remain per turn.
- Target linked external plugins per `design/architecture.md` are **STD**, **MCP**, and **Web** (`plugin-std`, `plugin-mcp-client`, `plugin-web` with default features disabled). Current code still registers `plugin-bashkit` and `plugin-rag`; replacing those two with `plugin-web` is queued below.

## Active coordination: Plugin API 0.16 rollout

The upstream **Plugin API 0.16** rollout adds streaming tool progress output (`emit` / `with_output`) and optional plugin-described interactive permission requests (`request_permission` / `with_approval`).

- **Upstream status:** clean local commits implement ABI/SDK, Core wiring, plugin action descriptions/progress, and Agent/Workshop progress integration on 0.16. Remote heads checked during review still precede the Core/plugin rollout commits. Full rollout, packaging, and installer verification remain unconfirmed; implementation commits alone do not establish rollout completion.
- **Runvil Assistant policy:** keep Assistant as a **separate follow-up** after the upstream rollout lands. Leave Assistant dependencies and plugin binaries matched at their current ABI until then.
- **When adopting 0.16 in Assistant:** update pins for Core, Plugin API, and linked plugins together; adopt plugin-described permission requests and streaming progress while preserving every rule (skipping review differs from losing a reviewer, approve the exact action shown, keep access checks in force, match each reply to its question, and keep progress separate from final tool results).

## Active story and ranked backlog

**Next story:** make each thread independently recoverable by moving the active turn slot and replay state out of the global `Threads` singleton into each `Thread`.

- **Acceptance criteria:** a pending approval in one chat never blocks starting or finishing another chat; `TurnKey` resolves start, resume, Stop, steering, and decisions against the owning thread; global `busy()` callers (`forget`, project mutation, shutdown) check only affected threads or resources; explicit approval resolution records cover allow, deny, and cancellation; reconnect restores the same pending request with its original identity and emits lightweight status updates for inactive chats without replaying alerts.
- **Last verified state:** `assistant-mcp` already uses one process-wide `PluginSet`, one `PluginRun` per conversation, and per-turn `HostResources` selection. Hidden desktop tests pass with the local Gemma BF16 model.
- **Next action:** all three detached worker worktrees match `master`; split per-thread admission across non-overlapping paths (thread registry, protocol/status updates, and integration/desktop tests), including the UI's global pending-turn guard.

**Ranked follow-up outcomes:**

1. **Durable effect recording separate from model history:** persist admitted inputs, decisions, dispatches, confirmed effects, and uncertain outcomes outside `Conversation::execute`'s success-only history commit so a failed follow-up or restart never erases evidence of an executed tool or triggers duplicate side effects. Check `runvil-journal` independence first.
2. **External plugin migration (STD, MCP, and Web):** replace `plugin-bashkit` and `plugin-rag` with `plugin-web` in `assistant-plugins`, pass `runvil/web-search` only to Web at call time, update dependent offers and tests, and keep localhost previews in the isolated browser.
3. **Adopt Plugin API 0.16 (once upstream lands):** repin together and integrate plugin-described approvals and streaming tool output.
4. **Loop and feature backlog (two UI features per agent-loop feature; track balance here across handoffs):**
   - **Loop:** context enrichment, steering guard and queued-message fixes, tool calls and reliable results, compaction, efficient inference, and Runvil plugin coverage (especially the MCP client and progressive tool discovery).
   - **UI:** project file access through `@` mentions and the right-side panel's folder view, Markdown previews, and diffs (selecting a filename grants no access to its contents), plus ordered image input validation and model-capability preflight, artifact previews and annotations, isolated browser view, multi-root projects, project rename guidance, Copy path, unified command/slash action registry with revision-checked settings, goal/persistent work, Activity/notifications, and troubleshooting diagnostics.
5. **Deferred:** earlier transcript history restoration (after file access, approvals, and tool reliability, while preserving recovery of the current turn and its pending decisions) and GitHub sign-in (until late).

## Open decisions and blockers

- **RAG / Bashkit scratch work:** confirm whether pending passage-search approval scoping and Bashkit error work should be dropped in favor of the STD, MCP, and Web plugin migration before spending more time on them. Older scratch patches remain under worker `target/` directories if needed for reference.
- **No active local-model blocker:** `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF` (BF16) is available locally for the required live turns.
- **Unverified packaging:** full native-window and extracted ZIP runs have not been rerun in the latest pass.
- **Review verification:** formatting, UI checks, chat/thread tests, UI unit tests, and the resolved all-features dependency boundary check pass. UI unit tests required execution outside the filesystem sandbox for esbuild ancestor-directory access. Full workspace lint/tests and live desktop checks were not rerun. Local commits are ahead of the remote; the latest remote CI rerun was cancelled, and the preceding run failed at formatting.

## Team and worktrees

- Main context orchestrates, runs desktop and live checks, commits, pushes, and tracks CI.
- Strive to keep all three detached worktrees (`../runvil-assistant-1`, `../runvil-assistant-2`, `../runvil-assistant-3`) busy concurrently on **non-overlapping files**; workers are not locked to the example focus areas in `AGENTS.md`.
- Check worktree heads and diffs after each handoff and sync them to `master` before assigning new work. Preserve useful scratch artifacts under worker `target/` directories.

## Verification and delivery

- Before every commit, run `cargo fmt --all --check`, `cargo clippy --locked --workspace --all-targets --all-features -- -D warnings`, `cargo test --locked --workspace --all-features`, UI checks (`npm run check`, `npm run test:unit`), the resolved dependency graph check (no `runvil-engine` or `runvil-harness`), and two isolated live desktop turns with `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF` (`--select`).
- Set `ASSISTANT_TEST_HIDDEN=1` when running isolated desktop tests to avoid stealing focus.
- Push tested commits to `master` without waiting on CI; track pending pushes and PR feedback until resolved.
- Run `cargo vibelight` and follow the companion review every 50 commits from the first Rust crate commit, counting via git history.

## Runvil gaps for the owner

Upstream shortcomings are tracked in [runvil-gaps.md](runvil-gaps.md). Record the gap there and move to another unblocked, user-visible feature.
