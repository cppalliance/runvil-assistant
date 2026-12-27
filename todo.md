# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — restore steering and tool approvals from the same snapshot

Reload during a pending review. The accepted queue row must stay locked,
its current text intact and its approval unchanged. Recover elapsed time
and steering in one read. Apply -1 target/registry/terminal/writer/paired.patch.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns recovery, removal.ts and draft IDs. desktop (-3)
owns file notes and draft ID UI. agent_loop (-2) owns MCP and project
tools. Only main integrates, runs desktop/live tests, updates contracts,
commits and tracks CI.

## Queue after architectural prerequisites

One loop feature since approval labels. After paired recovery, deliver
file-note keyboard/focus UI from -3. Then legacy label gating and hidden
path components, then Go to line. Keep draft IDs and deletion retry together
(-1 target/delete-recheck and target/registry/terminal/writer/atomic.patch
plus -3 draft-identity.patch). Normalize saved projects. Defer history.

## Verified state

- MCP escapes U+206A–F and U+1D173–1D17A in JSON and excludes them
  from names. Test mcp including a literal backslash, original dispatch,
  denial, history and the 64 KiB formatted limit. See review M1/C1.
- Tool labels distinguish repeated spaces and format characters. Read
  uses original paths. Copied searches include their scope. Test tool-paths,
  projects, read-preview, shell-time, search-filters, search-recovery,
  project-passages and passages.
- Direct /project/ paths work beyond 1,000 entries with no change
  to the tree cap. Test project-prefix, file-filter, file-mentions,
  project-files and Rust prefix_results_stay_sorted_in_oversized_folders.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
tested local tool discovery, the approved file read and a denied
attachment read. Use --select. MCP dispatch and model switches use
isolated fixtures, never the user's server settings. Release at b5e1ebb.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `e6e39f0`. Check a343d22, MCP approval commit.
No open PR at last check. Monitor Actions without waiting.

VibeLight and companion completed at `e6e39f0` (200), all seven outlines.
Next due at 250. Recount with `git rev-list --count 7c15d22..HEAD`.
See the VibeLight plan in chat for follow-ups. Reproduce against callers.

## Runvil gaps for the owner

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
