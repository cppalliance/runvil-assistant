# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — keep the file open while editing earlier mentions

Preview a draft @ link, then insert another before it. Keep the
unchanged file open and preserve keyboard focus. Close if the actual
target disappears. See -3 target/draft-preview-owner.patch.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main orchestrates on master. Check all three roles every 30 minutes, at
each handoff and after compaction per AGENTS.md. Preserve active diffs.
threads (-1) owns deletion, stale workspace saves and model switches.
agent_loop (-2) owns tool review labels and MCP discovery. desktop (-3)
owns in-draft file previews and selection. Only main integrates,
runs desktop/live tests, updates contracts, commits and tracks CI.

## Queue after architectural prerequisites

Model replay and first-draft saves cover the loop pair. Next maintain
the open preview across edits, support /project/ lookups (-2 target/
project-approval/project-prefix.patch), Delete retry (-1 removal.ts plus
target/delete-recheck/delete.patch), clearer tool labels and Glob scope.
Earlier transcript history deferred.

## Verified state

- A superseded socket can no longer replace the received draft list.
  Delete and its list update remain separate. A reload before the list
  arrives can lose a deletion. Test server, window, recovery, reconnect.
- Chats with private provider replay data require their original
  Runvil server/model ID. A different ID leaves the draft intact.
  Test context-guard, live-context, model-tools and recent-models.
- In a recent WebView the underlined filename of an unsent @ link
  opens Files. Test draft-mentions, file-mentions, mention-spaces,
  tree-to-chat, project-quote and file-reveal. Keep editable Markdown.
- MCP descriptions include the verified original name even for hashed
  aliases. The fixture denies contacts.write then dispatches only
  contacts.read. Test assistant-mcp, mcp, model-tools.
- README.md indexes features and suites. Compare the Codex screenshot in
  Temp, `codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png`.
  At 1121 × 758 CSS pixels, sidebar 250 px, header 34 px, conversation
  708 px wide, composer 14 px from bottom. Also check 390 px wide.

## Checks and delivery

Run the AGENTS.md checks and `npm test --prefix ui -- <suite>` for each
affected gesture, including desktop smoke. For each commit, run at least
two real local Qwen turns on the integrated build per AGENTS.md. Keep
fixtures in CI. Latest live pair on unsloth/unsloth/Qwen4-35B-A3B-GGUF
delayed a workspace save across reconnect and confirmed a removed
draft stayed gone. Two disposable chats approved and denied Read.
Use --select. Model switches and MCP use isolated fixtures.
Copying older worktree files preserves timestamps. Refresh mtimes of
integrated sources before rebuilding to avoid stale embedded assets.
Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `eee53ad`. Check e74b42e, draft ownership commit.
No open PR at last check. Monitor Actions without waiting.

VibeLight and companion completed at `ab85eb8` (150), all seven outlines.
Next due at 200. Recount with `git rev-list --count 7c15d22..HEAD`.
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
