# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — show elapsed time during long turns

The 345.7 s project Read and 74.6 s denial both passed but looked
stuck. Use Codex Working for… after one second, from pending.started.
Preserve approval, Stop and disconnected states. Give the opt-in test
runner a fixed phase and elapsed seconds every 20 s without model text.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
desktop (-3) owns activity.ts, transcript.ts and elapsed tests.
Main wires started in app.ts, keep -3 steering changes separate!
agent_loop (-2) owns live.mjs and live-progress.mjs. threads (-1)
checks approval expiry. All have later edits. Preserve when syncing.
For deadlines integrate -2 target/timeout-lib.rs as assistant-plugins/src/lib.rs
before -2 actual lib.rs + tests/read.rs + large-read.test.mjs.

## Queue after architectural prerequisites

Files filter UI landed after two loop fixes. User reports a stuck
wait, so ship elapsed UI first. Then deadlines + large Read. Resume
steering from -1 protocol + threads and -3 app.ts, connection, follow-ups,
target/steer-reconnect.test.mjs. Keep -1 MCP fixes, -2 mcp.test.mjs and
-1 removal.ts separate. Later @ spaces and per-file approval.

## Verified state

- Filter files searches collapsed folders with spaces, preserving draft,
  expanded tree and @ cancellation. Test file-filter, file-mentions,
  project-files, file-viewer and file-options. See target/file-filter.png.
- Resolve the current project and admit a turn under one lock. Removal
  winning the race leaves no turn or stale folder. Test server/session.rs,
  projects, project-rename, project-instructions and project-attachment.
- Stop during MCP settings resolution cannot create concurrent loads
  or publish canceled results. Test assistant-mcp + mcp + model-tools.
  A worker may outlast its caller. Keep the selection timeout.
- Empty MCP menu tells users to add or enable a server. A list of only
  broken entries still shows per-row guidance. Test mcp at 390 px.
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
passed local filter, original draft and separately approved Read in 345.7 s.
Denied an attachment in 74.6 s. No data disclosed before approval.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `ae1cfe9`. Check Files filter commit.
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
