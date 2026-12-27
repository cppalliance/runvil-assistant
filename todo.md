# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — search for a pattern across lines

Grep in a project with `multiline=true` should accept actual LF or CRLF,
show the exact reviewed pattern and return matching lines. Keep controls
and unintended multiline calls blocked. Verify with fixtures and local Qwen.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main integrates on master, owns contracts, tests the desktop and monitors
pushes. Every 30 minutes and at each handoff check the three workers in
AGENTS.md. Refill idle roles immediately. Current Grep assignments in
the detached worktrees are threads (-1) search-recovery.test.mjs,
agent_loop (-2) plugin validation and tests, desktop (-3) activity.ts.
Keep next-story probes separate. In -1 check oversized Grep diagnostics.
In -2 check filtered project scope. In -3 verify filtered approvals.

## Queue after architectural prerequisites

Two loop fixes (clipped results, uncertain MCP outcomes) then draft
recovery UI. Next pair starts with multiline Grep. Pinned plugin ignores
glob/type on single files. Require a directory for active filters. After
both fixes, preserve paused queued texts through reload (Codex thread_queue.rs).
Revisit public dynamic tool discovery when available.
See ../codex/codex-rs/core/src/mcp_tool_exposure.rs and ../lean read-only.

## Verified state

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
- Long batches preserve every completed result and pair skipped tool
  replies by ID. Stop offering tools after 64 attempts, 12 errors or
  4 MiB public intermediate text plus tool output. Count the full result
  before excerpting it. Steering preserves all counters. Test tool-budget,
  tool-errors, steer, turn_tests and large-output.
- Bashkit syntax errors now return corrective tool errors. Nonzero exits
  keep their exit status and show Command failed in nested history.
  Compare 509236. Test shell-parse, shell-time, large-output and window.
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
affected gesture, including desktop smoke. Keep automated runs on fixtures.
Find implementation bugs with live calls. Reproduce with fixtures before
changing behavior. For live diagnosis use only the user's authorized local model with
`npm run test:live --prefix ui -- unsloth/unsloth/Qwen4-35B-A3B-GGUF`.
Check the selector. No fallback. Full desktop suite for shared infrastructure,
unclear scope, PRs, nightly and portable ZIP. See tools/build-portable.ps1.

Push CI passed through `ba00427`. Check follow-up recovery.
No open PR at last check. Monitor Actions without waiting.

VibeLight ran at `fd16e28` (offset 100 from `7c15d22`). Next due at 150. Recount with `git rev-list --count 7c15d22..HEAD`.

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
