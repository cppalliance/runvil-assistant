# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — let the model finish after tool 12

Allow a final inference with all 12 results but no tool offers even on
steering. Hard reject a 13th call. Confirm a fresh turn gets tools again.
Test tool-budget and tool-errors.

## Architecture checkpoint

Compared with `../codex/codex-rs/app-server/tests/suite/v2/thread_resume.rs`
at b78f3a1653. Follow responsibilities and behavior, skip internal minutiae.
The app owns running turns beyond a single WebSocket. assistant-threads
tracks approvals, live progress and replay of the latest turn.
assistant-protocol owns Rust and generated TS contracts. assistant-server
owns authenticated transport and drafts. assistant-chat separates history,
turn orchestration and inference. assistant-plugins owns tool execution.
The desktop owns presentation and offline edits. Recheck reconnect,
recovery, queue-edit and escape-stop for lifecycle changes. One turn at
a time. A full reload or process restart differs from socket recovery.

## Team

Main owns master, shared contracts, desktop tests and pushes. Agent 1 owns
threads in runvil-assistant-1, Agent 2 the loop in -2, Agent 3 UI in -3.
Sync detached worktrees after each integration. Keep all three agents working on separate
assignments. Agent 2 owns turn.rs, 3 tool-budget.test.mjs, main
the Rust regression. Agent 1 works ahead on MCP queue recovery coverage.
Never stage stale snapshots, commit in a worktree or create branches.

## Queue after architectural prerequisites

Cycle completed with catalog recovery, tool rejoin and command time.
Reset. After tool budget, separate retry text from chip-only drafts on
queue Stop. Then fix a full webview reload orphaning a tool approval.
Use in-process turn identity. See thread_resume.rs:6429. Keep all
secrets, prompts and files out of browser storage. Continue to seek a public dynamic tool API.
See ../codex/codex-rs/core/src/mcp_tool_exposure.rs and ../lean read-only.

## Verified state

- Reconnect to an approved MCP call without replaying the decision.
  toolStarted precedes dispatch. Test mcp, reconnect, steer and recovery.

- Catalog snapshots survive reconnect. Test catalog-reconnect,
  effort-refresh. Runvil settings for in-flight turns remain frozen.

- Live context uses latest provider counts, never a sum. Test live-context
  for review, reconnect and Stop. See thread/tokenUsage/updated, 647747.

- Project instructions are explicit per turn. Test project-instructions.
  Review the root file as source first. No tool authority. Defer automatic
  loading until project trust is defined. See core/src/agents_md.rs.

- Diff preview (996625, 34058, 270627) works on unified .diff and .patch
  snapshots. Check diff-preview. No live Git comparisons yet.

- The per-turn picker lists enabled names without connecting. One server
  via assistant-mcp (plugin 870871e2). Display real tool and JSON, separate
  approval per call. No VFS grant. Static catalog max 64 tools / 64 KiB.
  Test mcp with a temporary vault and a loopback server.

- Steer on a plain queued row applies before the next inference, preserving
  approvals and the tool budget. Test steer for lost replies, rejection
  and Stop. See 147744 and app-server/tests/suite/v2/turn_steer.rs.

- Files (Ctrl+Alt+B) opens a project tree. Test project-files. Folder
  scope is one level, max 1,000 entries, preview up to 1 MiB UTF-8.
  Files never become model input through browsing. See 889117 and 842199.
- `fc18646` landed composer `@` filename search. See `file-mentions`
  (ziuA, JRie, D1Hc, UiGW, I5dx). Listing-only Glob, 100 ms debounce.
  Sent references show path on hover/focus. Click/Enter previews the local
  file, Escape restores focus. Test file-mentions. No model access. Keep
  raw Markdown for history and copy. See 509236 b4Sa.
- Drafts, registered projects and appearance persist locally. Chats,
  attachments and quotes are in memory. Shell uses private runvil-vfs
  copies. Never mount host folders. Keep exact approval scope for Read,
  ListDir, Glob and Grep. See `project-attachment` for path collisions.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. Use local fixtures, no live
provider calls. Full desktop suite for shared test infrastructure or
unclear scope, PRs, nightly, manual runs and portable ZIP. All 55 scenarios
passed on ZIP `c649b1d` in 405s. See `tools/build-portable.ps1`.

Push CI passed through `df83b96`. Check `34d15fd` and command time. No open PR
at last check. Monitor each push and PR feedback. Never wait for CI.

VibeLight ran at `fd16e28` (offset 100 from `7c15d22`). Next due at 150. Recount with `git rev-list --count 7c15d22..HEAD`.
Reproduce slow storage before changing startup.

## Runvil gaps for the owner

- GetDynamicTools, CallDynamicTool and argument validation are private in
  runvil-runtime (execute/scope.rs, scheduler/tool_call.rs) and runvil-lua.
  Need standalone discovery and validated resolution over rendered tools.

- Runvil VFS lists the entire directory before applying the limit. Need
  bounded enumeration and atomic no-follow file reads. The linked MCP
  plugin lacks a public typed lookup for original namespace/tool names.

- `runvil-journal` pulls in `runvil-engine` via `runvil`. Needs an independent
  journal. Do not duplicate Runvil run recording. Never use `runvil-engine`
  or `runvil-harness`, even transitively.
- Compact chat needs a public history compactor. In `c239685`, runvil-lua
  exports context admission but `plan_compaction_with_budget` is private.
- plugin-std `c3826b4` Glob matches literal case-sensitive fragments with
  a 15,000-byte cap. Need cancellable fuzzy file and directory search.
- Bashkit `e4c3ed6` and plugin-std return some model errors as trusted text
  in `pack.rs`. Need typed timeout and failure outcomes. Keep Caller::Model
  and the pinned outer timeout format. Never infer errors from command
  output or file contents.
