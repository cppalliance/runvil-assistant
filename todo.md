# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — keep Stop effective when its socket write is lost

Press Stop once while a tool waits for approval. If the connection drops,
wait for replay and retry Stop once on the same unfinished turn. Preserve
a finished response, queued messages and drafts. Never repeat a decision.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns removal.ts and tests for isolating Stop and approval
by chat and turn. agent_loop (-2) owns passages.rs and MCP review errors.
desktop (-3) prepares Files keyboard and diff tests. Main owns shared
changes, desktop and live tests, integration and delivery.

## Queue after architectural prerequisites

Tab UI follows both Read improvements. Next dropped Stop (-1 target/
stop-reconnect), typed passage errors (-2), diff folding (-3). Prioritize
turn-key isolation before allowing concurrent chats. Then MCP argument
errors, approval jump, delete recovery. Earlier history deferred.

## Verified state

- Tab completes an active @file in place. Focus traversal still works
  for unavailable results and /model. Test mention-spaces, file-mentions,
  file-filter, model-command.
- Allow later Reads of one project path for this turn from Approval
  options. Other files, new turns, Shell, temporary files remain separate.
  Test read-grant, command-grant, temporary-read and reconnect.
- Temporary Read rejects aliases and limits VFS access to the exact
  reviewed file, including files created by Shell. Test temporary-read,
  project-attachment, files, large-read, tool-errors and assistant-plugins.
- Grep entries include the virtual path in collapsed activity and
  Copy as Markdown. Hover to read a long path. Test search-recovery,
  search-filters, files and projects.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
used Tab on @release notes in the local release build. Previewed
the link at 390 px, returned to approval, allowed one line then denied
a separate Read. No implicit submit or file access. Use --select.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `c3fb5f2`. Check 6bedb68, Tab commit.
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
