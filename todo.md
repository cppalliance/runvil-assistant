# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — include reviewed project instructions

Open the project's AGENTS.md or AGENTS.override.md in Files, switch to
source, choose Use for this turn, then send. Share only the reviewed
snapshot (up to 32 KiB), omit it from future requests and never grant
tool permissions. See ../codex/codex-rs/core/src/agents_md.rs. Leave
automatic loading for future project trust support.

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
Sync detached worktrees after each integration. For project instructions,
1 owns project-instructions.test.mjs, 2 chat input and conversation,
3 the option and composer chip. Main owns the protocol and UI integration.
Never stage stale snapshots, commit in a worktree or create branches.

## Queue after architectural prerequisites

Steer, MCP and diff preview completed a cycle (2 loop, 1 UI). Reset.
Deliver blocking UI first. Count outcomes. Next focus on context
enrichment and recovery. Continue to seek a public dynamic tool API.
See ../codex/codex-rs/core/src/mcp_tool_exposure.rs and ../lean read-only.

## Verified state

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
  Sent references show path on hover/focus. Preserve raw Markdown for
  history and copy. See 509236 b4Sa and file-mentions.
  A reference never authorizes reading or sending file contents.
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

Push CI passed through `c649b1d`. Check diff preview. No open PR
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
