# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — mention a project file containing spaces

Type @release notes to select docs/release notes.md. Escape keeps prose
literal until a new @. Verify keyboard, /model, a narrow window and
separate approval for any model read.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) prepared approval expiry (chat/activity.rs), removal.ts
(target/delete-caller.patch) and target/history cache. Coordinates Read
grants (target only) with desktop (-3) who also prepared @ spaces,
approval focus and Grep paths including copied Markdown. Main owns
live-grep label. agent_loop (-2) prepared pre-MCP admission (chat
conversation.rs, turn.rs + input-limit test) and checks tool recovery.

## Queue after architectural prerequisites

Two MCP loop fixes landed after steering UI. Next @ spaces UI, then
approval expiry, pre-MCP admission and approval focus UI. Plan Read
grants, delete recovery, transcript on reload and Grep paths.

## Verified state

- MCP invalid arguments now have safe correction guidance. Backend
  details stay private. No automatic replay. Test assistant-mcp and mcp
  for exact approvals and a separately corrected tool call.
- MCP selection failures clear only the requesting chat's run. Other
  chats revalidate the effective configuration and reuse live catalogs.
  Test assistant-mcp, mcp and model-tools.
- Reconnect unlocks an unconfirmed Steer without repeating it. Exact
  ID and text reconcile a late confirmation without losing edited drafts.
  Test steer-reconnect, steer, queue-reload, queue-edit, reconnect, reload.
- Whole Read over 16 MiB fails based on a filled extra byte in std
  c3826b4. Text can retry a range. PDFs must fit even with ranges.
  Test large-read, tool-errors, search-recovery, project-attachment.
- One 30 s deadline spans local worker wait and execution after approval.
  Stop or timeout prevents late dispatch. Blocking OS I/O may finish later.
  Test assistant-plugins, shell-time, command-grant, large-output, steer.
- Working for… ticks after one second and catches up on reload from
  elapsedMs. The opt-in CLI reports wait phase every 20s. Test working-time,
  live-progress, projects, reload, reconnect, mcp, command-grant.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
dismissed MCP before denying an attachment and before recovering a
missing project file via a separately approved path. MCP server errors
used a disposable loopback fixture. Keep user settings separate.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `dd9e334`. Check c9d2553, e37f799, MCP arguments commit.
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
