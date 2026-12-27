# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — filter the Files tree

Find release notes.md in a collapsed folder, without sending anything
or opening it until selected. Enter previews the first match. Back
returns to it. Clear restores expanded folders. Check 390 px and @.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) prepared steering in assistant-threads + protocol (main
generated TS), checking failed MCP recheck. desktop (-3) prepared
Files filter with target/filter-app.ts, then steering changes on top,
now testing late edits. agent_loop (-2) prepared deadlines at
target/timeout-lib.rs then large Read, checking MCP -32602 handling.
Main integrates filter snapshot first. Preserve later edits on sync.

## Queue after architectural prerequisites

Two loop fixes (MCP setup + project admission) landed. Files filter UI
next. Then plugin deadlines, large Read, lost steering UI, MCP recheck
and typed invalid arguments. Preserve active worktree changes.

## Verified state

- Resolve the current project and admit a turn under one lock. Removal
  winning the race leaves no turn or stale folder. Test server/session.rs,
  projects, project-rename, project-instructions and project-attachment.
- Stop during MCP settings resolution cannot create concurrent loads
  or publish canceled results. Test assistant-mcp + mcp + model-tools.
  A worker may outlast its caller. Keep the selection timeout.
- Empty MCP menu tells users to add or enable a server. A list of only
  broken entries still shows per-row guidance. Test mcp at 390 px.
- Only offer reasoning levels that pass the same Runvil tool settings
  validation as Send. Test effort-refresh, queue-effort, catalog-reconnect,
  recent-models, model-tools and window.
- Grep on a named file over 16 MiB preserves the skip notice. Check
  the stat-only assumption when upgrading plugin-std c3826b4. Test
  assistant-plugins/tests/grep.rs and search-recovery.
- Reload a pending turn to restore the draft and up to eight text-only
  rows paused, in order. Steered replay removes only the consumed row.
  No files, quotes or relaunch recovery. Test queue-reload, reload and
  steer, including a missed Stop and a missed steering confirmation.
- Grep filters require a directory. A named file never bypasses glob
  or type. Test search-filters, project-attachment and search-recovery.
- Grep accepts real LF and CRLF with multiline=true. Review and copy
  the exact pattern as JSON. Test search-recovery and operation.rs.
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
blocked a rename during pending Read, then read the original project line.
A separate attachment denial disclosed nothing.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `0630c59`. Check b432300 and project admission.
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
