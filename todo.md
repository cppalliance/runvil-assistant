# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — recover an unsent follow-up during approval

Type while a tool waits for approval, reload, and keep the unsent text
with the same turn. Never transmit it to a provider, replay a decision or
turn a draft into a queued message. Compare Codex and reproduce first.
Keep prompts out of browser storage. Test reload, reconnect, Stop, queue.

## Architecture checkpoint

Follow Codex responsibilities. One PluginSet per process. A live chat owns
its plugin runs and packs across turns, Stop and reconnect. Forget and
shutdown release them. VFS copies, model offers, MCP selection and all
permissions expire with the turn. No host mounts in Shell. Use the plugin
loader directly until Runvil exposes its engine-independent PluginSet.

## Team

Main owns master, shared contracts, desktop tests and pushes. Agent 1 owns
threads in runvil-assistant-1, Agent 2 the loop in -2, Agent 3 UI in -3.
Use the three agents in parallel. Reuse threads, agent_loop and desktop
on their detached worktrees. Agree on interfaces and coordinate before
crossing scopes. Sync all three after each tested commit. Never
stage stale snapshots, commit in a worktree or create branches.

## Queue after architectural prerequisites

Two loop fixes (Shell errors and long batches) then the command grant UI.
Clipped results and MCP interruption addressed. Keep prioritizing tool
reliability. Revisit public dynamic tool discovery when available.
See ../codex/codex-rs/core/src/mcp_tool_exposure.rs and ../lean read-only.

## Verified state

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
- Reload uses two session UUIDs. Rust restores the latest pending turn
  and unanswered decision, including missed replies. No other rows, queue
  or process restart. Test reload and reconnect. Click before test keys.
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

Push CI passed through `31cab74`. Check `7f15300`, `293354a` and MCP Stop.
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
