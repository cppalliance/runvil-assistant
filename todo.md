# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — rank passages in one approved project file

Ask for the relevant passages of a long @-mentioned document. Add a
project-only SearchProjectFile offer beside SearchAttachment. Require an
exact /project/file and a short query, show project label, path and query
before approval. Only after approval use Scope::File + Grant::open_preview
and the existing bounded Runvil RAG ranking. Never expose neighboring files
or a host path. Block .git, directories, aliases and ambiguous names.
Verify denial, successful output, oversized input and attachment isolation.
See passages.rs, project.rs, projects.test.mjs and project-attachment.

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
Use the three agents in parallel. Reuse threads, agent_loop and desktop
on their detached worktrees. Agree on interfaces and coordinate before
crossing scopes. Sync all three after each tested commit. Never
stage stale snapshots, commit in a worktree or create branches.

## Queue after architectural prerequisites

Cycle 1 UI (MCP configuration), 1 loop (model defaults). One loop left.
Then preserve drafts when
a selected effort disappears. Revisit public dynamic tool discovery.
See ../codex/codex-rs/core/src/mcp_tool_exposure.rs and ../lean read-only.

## Verified state

- Default turns thinking off only as required on switchable tool routes.
  Tested model-tools against a local Chat Completions fixture. Approval
  timed out on old code and works after the fix, no live model calls.

- Reload uses only two UUIDs in sessionStorage. Rust restores the exact
  input and activity of the latest pending turn, including a missed answer.
  No prior rows, queued drafts or process restart. Check reload and reconnect.
  Tested both commands once via private copy markers, Stop and follow-up.

- Editing queued text hides the manual draft's MCP and instructions
  choices. Stop leaves them intact. Check mcp and project-instructions.
  Activate the WebView with a click before sending the first test key.
- Test tool-budget, tool-errors and steer. No tools offered after call 12.
- Reconnect to approved tools without replaying decisions. Check mcp,
  reconnect, live-context, catalog-reconnect and effort-refresh. Tool
  times exclude approval. See 509236 specificElapsed and YQfv.
- Reviewed project instructions are explicit for one turn. No automatic
  loading pending project trust. Test project-instructions.
- MCP picker shows local configuration errors (Runvil target_error).
  Check mcp. Codex bundle 399202 shows per-server status. Runvil checks
  settings locally until send. One server per turn, one approval per call.
  No file grant. Static catalog up to 64 tools and 64 KiB.
- Diff preview (996625, 34058, 270627) reads .diff and .patch snapshots.
  No live Git comparisons yet. Test diff-preview.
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

Push CI passed through `685860c`. Check `686b438` and model defaults.
No open PR at last check. Monitor Actions without waiting.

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
