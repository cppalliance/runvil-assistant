# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — recover from a selected MCP server’s oversized tool catalog

Explain why sending stopped before inference. Distinguish MCP discovery
from a tool call. Keep the draft and attachments editable for a deliberate
retry without that server. No silent catalog truncation.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns removal.ts and elapsed time on recovery. agent_loop
(-2) owns MCP diagnostics and invisible text in approvals. desktop (-3)
owns Files tree navigation and MCP activity. Only main integrates,
runs desktop/live tests, updates contracts, commits and tracks CI.

## Queue after architectural prerequisites

Steering recovery is first loop fix since approval notice UI. Next MCP
catalog limits (-2 target/catalog-error), mixed activity (-3 mcp-mixed
and mcp-mixed-after-catalog), invisible MCP arguments, elapsed time,
Reveal open file UI. Delete recovery (-1 target/delete-recheck) and
MCP alias clarity follow. Earlier history deferred.

## Verified state

- Stopped/failed turns retain accepted steering in the retry draft
  unless it would overwrite a newer draft. Test steer, steer-reconnect,
  queue-reload. Oversize retries must be shortened manually.
- Click the composer notice to return to a pending review in another
  chat. Offline clears it, reconnect restores it. Test approval-interrupted,
  command-grant, reconnect, file-mentions and read-grant.
- Grep reports that no files were searched when it made no VFS
  requests. Keep existing missing-file and oversized-file handling.
  Test assistant-plugins, search-recovery, search-filters, tool-errors.
- Reload after a lost Stop retries once only after replay of the same
  unfinished turn. Read-only storage keeps Stop available. Test
  queue-reload, stop-reconnect, reload and escape-stop.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
denied a private Read, steered to another file and stopped at the
new approval. Manual retry retained both inputs and read only the
fresh approved line. Use --select and verify nested control keys.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `f7c4ece`. Check 08eba94, steering retry commit.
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
