# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — open a project file from its completed Read

Click a successful Read path to preview the current disk contents
in Files. Keep the original output separate and searchable. No extra
prompt, new tool call or access through disabled links.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns removal.ts, Stop reload and storage tests.
agent_loop (-2) owns MCP catalog and Grep diagnostics. desktop (-3)
owns Read links, their test and target/read-preview-shared.patch.
Main owns contracts, desktop/live tests, integration and delivery.

## Queue after architectural prerequisites

Chat-scoped controls and MCP corrections follow diff folding UI.
Next Read link UI (-3). Then recover Stop across full reload (-1
target/stop-reload), Grep guidance (-2), approval jump, MCP catalog
guidance. One active turn pending isolated subscriptions. History deferred.

## Verified state

- MCP argument limit applies to rendered JSON including escapes. Test
  assistant-mcp, mcp and tool-errors. Local MCP fixture verified block
  before dispatch and fresh approval for a corrected call.
- Stop and approval now use both chat and turn like Steer. Nested
  TurnKey. Test stale IDs, same project labels, replay and lost writes
  via assistant-threads, reconnect, stop-reconnect, reload, queue-reload.
- Click a diff header to fold it, Alt-click for all. Keep focus and
  Find on visible changes, copy full source. Test diff-preview, file-find,
  find-options, rich-preview.
- Missing temporary copies, oversized text and non-text each have
  distinct passage search guidance. Test passages, project-passages,
  tool-errors, temporary-read.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
found one temporary project file with Glob, allowed one line and
denied a fresh Grep. Live MCP shares the provider vault, so keep MCP
tests isolated on fixtures. Use --select and verify nested keys.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `66875a3`. Check 1ff6e15, MCP argument limit commit.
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
