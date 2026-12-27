# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — bound tool waits after Stop

A stopped Read can leave the old worker in blocking I/O. The next
approved tool in this chat must time out instead of waiting forever.
A timed-out queued Shell must never run later. Keep the lock on the worker.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) prepared steering + protocol (main generated TS), separately
MCP recheck, expiration in assistant-chat/activity.rs and removal.ts.
desktop (-3) prepared steering in app.ts, connection.ts, follow-ups.ts
and generated protocol.ts. See -3 target/steer-reconnect.test.mjs.
agent_loop (-2) prepared deadlines and Read. Integrate -2
target/timeout-lib.rs as crates/assistant-plugins/src/lib.rs FIRST.
Stage just its committed index version in -2 when syncing. Next take
actual -2 lib.rs + tests/read.rs + ui/test/large-read.test.mjs.
Use -2 target/{deadline-live,large-read-live}.mjs from main with exact
selector after review. Keep -2 ui/test/mcp.test.mjs separate.

## Queue after architectural prerequisites

User saw a long wait, so shipped live elapsed feedback after Files
filter. Next deadlines + large Read, lost steering UI (add steering:null
to reconnect.test.mjs and server/tests/it/main.rs). Then MCP failed
recheck, typed ToolInvalidArguments for -32602 and @ spaces (see -3
target/mention-spaces.test.mjs). Also approval expiry, delete recovery
(-1 target/delete-ack.test.mjs) and per-file turn approval.

## Verified state

- Working for… ticks after one second and catches up on reload from
  elapsedMs. The opt-in CLI reports wait phase every 20s. Test working-time,
  live-progress, projects, reload, reconnect, mcp, command-grant.
- Filter files searches collapsed folders with spaces, preserving draft,
  expanded tree and @ cancellation. Test file-filter, file-mentions,
  project-files, file-viewer and file-options. See target/file-filter.png.
- Resolve the current project and admit a turn under one lock. Removal
  winning the race leaves no turn or stale folder. Test server/session.rs,
  projects, project-rename, project-instructions and project-attachment.
- Reload a pending turn to restore the draft and up to eight text-only
  rows paused, in order. Steered replay removes only the consumed row.
  No files, quotes or relaunch recovery. Test queue-reload, reload and
  steer, including a missed Stop and a missed steering confirmation.
- MCP Stop after dispatch without output shows Outcome unknown and
  reviewed arguments, even on replay. No automatic retry. Test mcp.
- MCP selection lasts one turn. Recheck settings before dispatch, even
  after catalog reuse. No file grant. Limit 64 tools and 64 KiB.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
observed a live timer during an approved project Read, a clean denial
on an attachment, and no residual timer after either. The earlier 345.7s
turn completed. Each inference has its own timeout.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `27b2972`. Check live elapsed commit.
No open PR at last check. Monitor Actions without waiting.

VibeLight and companion completed at `ab85eb8` (150), all seven outlines.
Next due at 200. Recount with `git rev-list --count 7c15d22..HEAD`.
See the VibeLight plan in chat for follow-ups. Reproduce against callers.

## Runvil gaps for the owner

- Confirmed live on plugin-std c3826b4. Read offset 42, limit 1 on a
  one-line file and offset 1 on the literal diagnostic both yield the same
  completed text "Error: Offset 42 is beyond file length (1 line)".
  read/scan.rs:44 errors but pack.rs:114 loses the failure for model
  calls. Need typed failures. Never classify by file contents.

- RAG clear retains cumulative limits (32 MiB and 4,096 mutations in
  678a09a). Need a bounded reset for long chats. Use Grep or Read on failure.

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
- Bashkit e4c3ed6 and plugin-std need typed model failures. Only
  recognize pinned bare Bashkit diagnostics outside the exit envelope.
  Retain Caller::Model. Never infer failures from file or command output.
