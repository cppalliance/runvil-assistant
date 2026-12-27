# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — keep a lost Stop effective across a full window reload

Stop at an approval, lose the outbound write and reload. Retry once
only for the same unfinished turn after replay. Keep the queue paused
and the separate draft intact. Do not redispatch or approve on recovery.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns removal.ts and Stop reload recovery. agent_loop
(-2) prepares Grep and MCP catalog guidance. desktop (-3) prepares
MCP activity rows. Main owns contracts, integration, desktop and live
tests and reporting. All scratch artifacts are in each worktree's target.

## Queue after architectural prerequisites

Read preview UI follows control isolation and MCP argument guidance.
Next Stop (-1 target/stop-reload/HANDOFF.md and guarded.patch), Grep correction
(-2 target/grep-recovery.patch), approval jump, catalog guidance, delete
recovery and MCP activity. Isolate subscriptions before multiple active
turns. Earlier history deferred.

## Verified state

- Successful project Read paths open the current file locally. Keep
  the recorded result, Find, focus, drafts and links after a failed
  preview. Disable links on removal. Test read-preview, projects,
  large-read, read-grant, file-mentions and file-find.
- MCP argument limit applies to rendered JSON including escapes. Test
  assistant-mcp, mcp and tool-errors. Local MCP fixture verified block
  before dispatch and fresh approval for a corrected call.
- Stop and approval now use both chat and turn like Steer. Nested
  TurnKey. Test stale IDs, same project labels, replay and lost writes
  via assistant-threads, reconnect, stop-reconnect, reload, queue-reload.
- Click a diff header to fold it, Alt-click for all. Keep focus and
  Find on visible changes, copy full source. Test diff-preview, file-find,
  find-options, rich-preview.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
used the release desktop to approve one project line, preview a
local change without a model request, then deny the next turn. Use
--select in disposable profiles and check both thread and turn IDs.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `1ff6e15`. Check f820f6d, Read preview commit.
No open PR at last check. Monitor Actions without waiting.

VibeLight and companion completed at `ab85eb8` (150), all seven outlines.
Next due at 200. Recount with `git rev-list --count 7c15d22..HEAD`.
See the VibeLight plan in chat for follow-ups. Reproduce against callers.

## Runvil gaps for the owner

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
