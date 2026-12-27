# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — keep the results of long tool batches

A response with more calls than remaining slots loses approved results.
Preserve paired errors for every skipped call with a single public notice.
Bound work and retained output separately. Test tool-budget and tool-errors.
Follow with explicit Shell grants. Never infer consent on reconnect.

## Architecture checkpoint

Compared with `../codex/codex-rs/app-server/tests/suite/v2/thread_resume.rs`
at b78f3a1653. Follow responsibilities and behavior, skip internal minutiae.
One PluginSet per process (assistant-plugins/plugins.rs). One live chat
owns the Runvil runs and packs in Conversation.plugins. Keep them across
turns, Stop, switching chats and reconnect. A window can show many chats.
Keep VFS, offers, MCP selection and approvals turn-local. Release runs on
forget or shutdown. Test mcp, passages, project-passages, file-mentions,
projects, reload, steer and reconnect. Runvil's own PluginSet lives in
harness-runner with a runvil-engine dependency. Use harness-plugin-loader
directly until the owner exposes the type independently.

## Team

Main owns master, shared contracts, desktop tests and pushes. Agent 1 owns
threads in runvil-assistant-1, Agent 2 the loop in -2, Agent 3 UI in -3.
Use the three agents in parallel. Reuse threads, agent_loop and desktop
on their detached worktrees. Agree on interfaces and coordinate before
crossing scopes. Sync all three after each tested commit. Never
stage stale snapshots, commit in a worktree or create branches.

## Queue after architectural prerequisites

Reference menu and search validation complete. Reload restores the selected
project and reviewed Read accepts whole JSON numbers. Next, tool failures.
Codex core/src/session/turn.rs:927 has no ordinary fixed call count.
Our 12 attempts include denied and blocked calls. Eight limits steering.
Timeline replay relies on bounded steps. Address runaway loops and retained
bytes before lifting the cutoff. Test tool-budget, tool-errors and steer.
Revisit public dynamic tool discovery when available.
See ../codex/codex-rs/core/src/mcp_tool_exposure.rs and ../lean read-only.

## Verified state

- Bashkit syntax errors now return corrective tool errors. Nonzero exits
  keep their exit status and show Command failed in nested history.
  Compare 509236. Test shell-parse, shell-time, large-output and window.

- WebView reload of a blank project used to lose its tools. Keep only
  the registered ID in window session storage. See projects, reload and
  bundle 509236 activeWorkspaceRoot. Read requests no longer encourage
  speculative batches. Test ranges against the real pinned plugin.
- Invalid search options blocked before review. Test search-recovery.
- Sent @ reference context menu Open file and Copy path. Bundle 509236
  markdown.fileReference. Test file-mentions, tree-to-chat, image-copy.
- Runvil precheck guards known limits. Measurements apply to one turn
  with unchanged offers. Model tool excerpts preserve full display.
  Test input-limit, large-output, mcp, steer. Codex context_manager/history.rs:807.
- Workspace and reviewed instructions are ephemeral. Runvil groups user
  messages on the fixture wire. See model_visible_layout.rs:268.
- Read, SearchProjectFile and preview share Grant::open. Exclude .git
  before review. Check regular file and aliases after approval, including
  inside the root. Test projects, project-passages, project-attachment.
  See target/project-read.png. Atomic reads still need Runvil support.
- Reload uses two session UUIDs. Rust restores the latest pending turn
  and its unanswered decision, including a missed reply. No prior rows,
  queues or process restart. Test reload and reconnect.
- Activate WebView with a click before test keys.
- Reviewed project instructions are explicit for one turn. No automatic
  loading pending project trust. Test project-instructions.
- MCP server selection applies once. Same thread can reselect a cached
  catalog, even after Stop. Recheck settings at dispatch. No file grant.
  Static catalog up to 64 tools and 64 KiB. See mcp and bundle 399202.
- Diff preview (996625, 34058, 270627) reads .diff and .patch snapshots.
  No live Git comparisons yet. Test diff-preview.
- Files tree, @ and previews never share contents with the model.
  See 178391, 889117, 842199, 509236 b4Sa. Test project-files and file-mentions.
- Drafts, registered projects and appearance persist locally. Chats,
  attachments and quotes are in memory. Shell uses private runvil-vfs
  copies. Never mount host folders. Keep exact approval scope for Read,
  ListDir, Glob and Grep. See `project-attachment` for path collisions.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. Keep automated runs on fixtures.
Find implementation bugs with live calls. Reproduce with fixtures before
changing behavior. For live diagnosis use only the user's authorized local model with
`npm run test:live --prefix ui -- unsloth/unsloth/Qwen4-35B-A3B-GGUF`.
Check the saved selector. No fallback. Full desktop suite for shared infrastructure or
unclear scope, PRs, nightly, manual runs and portable ZIP. All 55 scenarios
passed on ZIP `c649b1d` in 405s. See `tools/build-portable.ps1`.

Push CI passed through `87d77da`. Check `7c192b7` and Shell handling next.
No open PR at last check. Monitor Actions without waiting.

VibeLight ran at `fd16e28` (offset 100 from `7c15d22`). Next due at 150. Recount with `git rev-list --count 7c15d22..HEAD`.
Reproduce slow storage before changing startup.

## Runvil gaps for the owner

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
- Bashkit `e4c3ed6` and plugin-std return some model errors as trusted text
  in `pack.rs`. Need typed timeout and failure outcomes. Keep Caller::Model
  and the pinned outer timeout format. Never infer errors from command
  output or file contents.
