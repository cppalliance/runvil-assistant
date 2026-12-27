# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — explain how to restore file tools for older projects

Show a direct rename hint before Send. Keep it through a failed rename
and clear it on success. -3/target/rename-busy.patch and legacy-hint/
legacy-hint.patch. Derive Project.needsRename in Rust, never persist it.
Update the wire assertion in assistant-server/tests/it/main.rs.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns queue handoff and active turn recovery. desktop (-3)
owns project hints and Copy path. agent_loop (-2) owns search grants
and MCP names. Only main integrates, runs desktop/live tests, updates
contracts, commits and tracks CI.

## Queue after architectural prerequisites

Two loop outcomes since Go to line. UI next. Then queued Ask handoff
(can lose remaining rows on a fresh reload), MCP name clarity (-2
target/mcp-discovery-review), Copy path (-3 target/file-navigation).
Passage grant in -2 target/listing-grant and -3 target/passage-grant.
Earlier history deferred.

Checkpoint at 209. SPA guide gaps include cleanup of crash leftovers,
retry reset after Ready flaps, and a module size ratchet. Separate
follow-up sync from app.ts during queue work. Consider project access
outside assistant-plugins. VibeLight 200 five major fixes in master,
direct steering validation still open. See -1 scratch C2.

## Verified state

- Keep blank U+0085 out of queue snapshots so valid rows survive reload.
  Test queue-reload, queue-edit, queued-text and steer (13 passed).
- Draft UUIDs survive first Send, delete retries and stale saves.
  Test draft-identity, delete-ack, window, projects, reload. Upgrade
  persists on save. Older builds can't load migrated files (README).
- Ctrl+L in source previews a line, Enter stays and Escape restores.
  Checked 390 and 1121 px, including scrollbar clearance. Test go-to-line,
  file-find, file-options, project-quote and file-note.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
on the local release for this commit restored paused queue, approval and
draft, approved one line, denied the other. Used no final LF after hitting
the known plugin issue. Use --select. MCP dispatch uses fixtures.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `ce539ec`. Check blank queue commit.
No open PR at last check. Monitor Actions without waiting.

VibeLight and companion completed at `e6e39f0` (200), all seven outlines.
Next due at 250. Recount with `git rev-list --count 7c15d22..HEAD`.
See the VibeLight plan in chat for follow-ups. Reproduce against callers.

## Runvil gaps for the owner

- plugin-std c3826b4 Read with limit 1 on a line ending in LF reports
  one line not shown. Confirmed live and in read/scan.rs:116–155. It
  counts a final empty line. Do not strip messages from plugin output.

- Pinned c239685 preserves private replay across model IDs. Need a
  public cross-model projection retaining public tool exchanges and
  provider identity that detects a URL change behind an unchanged ID.

- plugin-std c3826b4 returns formatted text for Glob and ListDir.
  Need typed final matches for links. Never parse output as paths.

- Confirmed live on plugin-std c3826b4. Read offset 42, limit 1 on a
  one-line file and offset 1 on the literal diagnostic both yield the same
  completed text "Error: Offset 42 is beyond file length (1 line)".
  read/scan.rs:44 errors but pack.rs:114 loses the failure for model
  calls. Need typed failures (also binary and PDF errors). Never classify by file contents.

- RAG clear retains cumulative limits (32 MiB and 4,096 mutations in
  678a09a). Need a bounded reset for long chats. Use Grep or Read on failure.

- GetDynamicTools, CallDynamicTool and argument validation are private in
  runvil-runtime (execute/scope.rs, scheduler/tool_call.rs) and runvil-lua.
  Need standalone discovery and validated resolution over rendered tools.
  Offline probe confirmed 65 small tools or 40 long descriptions block
  inference. No silent truncation or local copy of the resolver.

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
