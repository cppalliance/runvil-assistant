# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — split the application shell and protect drafts during Delete

Extract feature ownership from app.ts. One action policy for click,
keyboard and rendering. Pending deletion must block editing even from
attachment and queue controls. Tests and modules in -1/-2/-3 target/app-refactor.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns queued sends and the turn controller. desktop (-3)
owns Files, activity and chat navigation. agent_loop (-2) owns socket
recovery, validation and shortcuts. Main owns composer, drafts, app.ts,
contracts, integration, desktop/live tests, commits and rolling CI.

## Queue after architectural prerequisites

Complete the user-requested TS refactor. App composition root, turn and
draft ownership, models, sidebar, shortcuts. Then split activity and
label MCP identities clearly (-2 target/mcp-discovery-review and -3
target/activity-cleanup), lower remaining size exceptions to zero.
Use fast isolated tests then full desktop suite on the final ZIP.
Two loop outcomes since Files. UI next. Afterward project rename hint,
passage grants and Copy path. SPA crash cleanup and VibeLight 200 direct
steering validation still open. Earlier history deferred.

## Verified state

- AskQueued saves the remaining draft and text rows outside the input.
  Test queue-reload, queue-effort, queue-edit, queue, queued-text,
  stop-reconnect, steer-reconnect. Live probe ui/test/live-queue.mjs.
- Stop after three automatic reconnects without progress. Verify
  reconnect, recovery, reload, steer-reconnect and stop-reconnect.
  Run npm run test:unit --prefix ui for fast tests without a desktop.
- Files owns the view after Back or Reveal. Removing the original draft
  mention keeps later previews open. Test draft-mentions, file-reveal,
  file-filter, file-mentions, tree-to-chat, file-viewer and project-files.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Gemma BF16 turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/gemma-4-26B-A4B-it-GGUF
on the debug build restored both approvals across reload, kept the
unsent queue and draft, approved one Read and denied the second.
Local release 2cd17ef. MCP dispatch uses fixtures. Use --select.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `0e28857`. Check atomic queue handoff commit.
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
