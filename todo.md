# Runvil Assistant working memory

Read AGENTS.md first. Master only. External repos are read-only. The
background run remains paused. This pass is the Runvil Host migration.

## Architecture checkpoint

Pinned vinniefalco/runvil-core 9690b680 (ahead of cppalliance/master).
Use runvil_host for model clients, keys, VFS and plugins. Keep shared
types in runvil_types. No runvil-engine or runvil-harness, even transitively.
Host installs linked local plugins once. Each live chat keeps one PluginRun
and its ready Packs across turns, Stop and reconnect. The composer gets
a separate Glob scope. The dispatch lock also protects lazy RAG and
cleanup. Approvals, VFS copies and model offers remain per turn.
MCP uses Host's low-level load_with for just the selected server.
Never send its credentials to the local PluginSet. Recheck the saved
server before dispatch. No host mounts in Shell.

## Next story when resumed

Retain passage-search approval for one file for one turn. Verify another
file or turn asks again. Review -2 target/listing-grant/search-file.patch,
protocol-reference.patch and target/passage-after-activity/passage-grant
and passage-grant-retry patches. Regenerate TS from Rust. Then steering
(-1 target/c2-guard), rename guidance (-3 target/legacy-hint/refactored),
Copy path. History deferred.

## Team

Main orchestrates, tests desktop/live, commits, pushes and tracks CI.
Check all three worktrees every 30 minutes and after each handoff per
AGENTS.md. Host pass assignments were MCP and stalled workers (-1), model
catalog and dependency audit (-2), icons and hidden verification (-3).
Preserve scratch artifacts under each target.

## Checks and delivery

- Host migration verified with strict Clippy, fmt, 198 Rust tests,
  UI typecheck/lint, 17 UI unit tests and the all-target dependency graph.
  Hidden WebView2 passed 19 cases covering MCP, reconnect, files, Stop,
  permissions, mentions and passages, then six including catalog reload,
  shell grants and the revised mention lookup. Debug and release PE icon
  resources match all seven ../runvil/icon-kit/favicon.ico sizes.
- Two live debug turns on unsloth/unsloth/gemma-4-26B-A4B-it-GGUF
  (--select) approved a project Read and declined an attachment Read.
  Both verified the selector and tool activity. Use ASSISTANT_TEST_HIDDEN=1
  with isolated desktop tests to avoid taking focus. See README. No full
  native window or ZIP run this pass. Earlier ZIP run stopped.
- Push CI green through 9f1a854. Check the Host migration push by SHA.
  No open PR at last check. Never wait for CI.
- VibeLight and companion completed at e6e39f0 (200), all seven outlines.
  Next due at 250. Recount with git rev-list --count 7c15d22..HEAD.

## Runvil gaps for the owner

- Host needs Lua-independent UsageAnchor, estimate_tokens and precheck.
  Keep runvil-lua only for these. No public history compactor yet.
- Host selected_view filters Packs but still lists and reattaches all
  plugin handles. A failed run-begin stays cached for that PluginRun.
  Host has no per-server credential rotation on an existing PluginSet.

- plugin-std c3826b4 Read with limit 1 on a line ending in LF reports
  one line not shown. Confirmed live and in read/scan.rs:116–155. It
  counts a final empty line. Do not strip messages from plugin output.

- Earlier c239685 preserves private replay across model IDs. Need a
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

- Recheck runvil-journal independence before adopting it. Do not duplicate
  Runvil recording or bring in Engine or Harness.
- plugin-std `c3826b4` Glob matches literal case-sensitive fragments with
  a 15,000-byte cap. Need cancellable fuzzy file and directory search.
- Bashkit e4c3ed6 and plugin-std need typed model failures. Only
  recognize pinned bare Bashkit diagnostics outside the exit envelope.
  Retain Caller::Model. Never infer failures from file or command output.
