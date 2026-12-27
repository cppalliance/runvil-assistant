# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — pause queued texts on webview reload

While an approval is pending, reload with an ordered queue and a
distinct unsent draft. Keep plain text only. Resume explicitly after
Stop. Do not resend a steering request. Reconcile Steered by row ID.
See Codex thread_queue.rs and -1 target/queue-reload.test.mjs.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns Rust thread state, desktop (-3) owns queue/display.
Main owns protocol (in -1 with generated TS), -3 turn-recovery.ts,
server integration and desktop tests. agent_loop (-2) prepares the
effort picker in catalog.rs and effort-refresh.test.mjs. Save -1
crates/assistant-plugins/tests/grep.rs for the oversized search story.

## Queue after architectural prerequisites

Two loop features (multiline and filtered Grep) landed. Queue reload
UI next. Then fix oversized Grep losing its skip notice and reject
unsupported reasoning effort before Send, followed by UI. Prioritize
tool reliability. Revisit public discovery when Runvil supports it.

## Verified state

- Grep filters require a directory. A named file never bypasses glob
  or type. Test search-filters, project-attachment and search-recovery.
- Grep accepts real LF and CRLF with multiline=true. Review and copy
  the exact pattern as JSON. Test search-recovery and operation.rs.

- Webview reload restores up to 64 KiB of unsent follow-up text for the
  same turn from Rust memory. No queue, file, quote or process recovery.
  Test reload, reconnect, queue-edit and Stop. No browser or disk copy.
- MCP Stop after dispatch without output shows Outcome unknown and
  reviewed arguments, even on replay. No automatic retry. Test mcp.
- Preserve the Bashkit e4c3ed6 stream warning and nonzero status even
  through model clipping. Test large-output, plus output.rs unit tests.
- Shell Approval options → Allow commands for this turn. Rust owns
  the grant across reconnects. It expires with the turn. Other tools
  still ask. Bundle 509236. Test command-grant, reload, reconnect,
  steer. See target/command-grant.png.
- WebView reload of a blank project used to lose its tools. Keep only
  the registered ID in window session storage. See projects, reload and
  bundle 509236 activeWorkspaceRoot. Read requests no longer encourage
  speculative batches. Test ranges against the real pinned plugin.
- One-turn project instructions are explicit. @ and previews never share
  contents. Grant::open checks files and aliases after approval. Keep
  .git excluded. Test project-attachment for temporary path collisions.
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
passed a three-file directory Grep with both filters and a missing-file
recovery. One earlier unexpected Read stopped before approval.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `ab85eb8`. Check the filtered Grep commit.
No open PR at last check. Monitor Actions without waiting.

VibeLight and companion completed at `ab85eb8` (150), all seven outlines.
Next due at 200. Recount with `git rev-list --count 7c15d22..HEAD`.
After the Grep and queue stories, fix the picker offering unsupported
High (reproduced in effort-refresh when sending before refresh). Check
MCP cancellation during load, local tool deadlines and atomic project
lookup at admission. See the VibeLight plan in chat.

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
