# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — recover a stale MCP catalog on explicit selection

Chat B discovers a newer listing. If chat A's call now fails with
ToolTransport, a fresh selection in A should refresh only A's pack,
keeping its RunHandle. Never replay a call or infer its outcome.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) prepared removal.ts + target/delete-caller.patch and
target/read-grant. Also target/history/threads-history.patch and
server test preparation. desktop (-3) owns Grep paths, prepared
target/read-grant-ui.patch plus previous turn tests, checks Files.
agent_loop (-2) prepared stale catalog recovery, target/live-read-grant.mjs
and fixes mixed-case .GiT in project listings (assistant-plugins).

## Queue after architectural prerequisites

Approval focus UI followed two loop changes. Next stale MCP pack recovery
and one-file Read grant, then Grep paths UI (update live-grep label).
Follow with .GiT filtering, delete recovery and earlier turns on reload.

## Verified state

- Ctrl+Alt+A hides an overlay, keeps a side-by-side preview, and focuses
  a waiting approval. Ctrl+Alt+B reopens it without refetch. Reproduced
  before fix, passed file-mentions, chat-keys and side-panel after.
- Model input admission includes history, workspace and instructions
  before MCP discovery. Tool schemas are outside Runvil's estimate.
  Test assistant-chat, input-limit, mcp, project-instructions, model-tools.
- Review expiry at five minutes wins even if the decision is queued.
  No toolStarted on timeout. Test assistant-chat, command-grant,
  escape-stop and reconnect.
- @release notes matches filenames containing spaces. Escape and @ plus
  immediate space keep text literal. Test mention-spaces (390px),
  file-mentions, file-filter, model-command and prompt-history.
- MCP invalid arguments now have safe correction guidance. Backend
  details stay private. No automatic replay. Test assistant-mcp and mcp
  for exact approvals and a separately corrected tool call.
- MCP selection failures clear only the requesting chat's run. Other
  chats revalidate the effective configuration and reuse live catalogs.
  Test assistant-mcp, mcp and model-tools.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
used Ctrl+Alt+A at 390px from Markdown preview. Both unsent drafts
survived without a decision. Allowed then denied the expected project
Read in separate tests. The live check targets rendered Markdown.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `d157821`. Check d561566, approval focus commit.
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
