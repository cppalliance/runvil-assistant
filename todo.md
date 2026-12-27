# Runvil Assistant working memory

Read AGENTS.md first. Development resumed through 2026-12-28 03:12 UTC.
Integrate on master only. External repositories are read-only.

## Next story — project files in the side panel

Open Files for a selected project. Expand a folder and deliberately open
a text or Markdown preview. Never send names or contents to the model
through this gesture. Check 889117 workspaceBrowser and 842199 openFile.

## Architecture checkpoint

Compared with `../codex/codex-rs/app-server/tests/suite/v2/thread_resume.rs`
at b78f3a1653. Follow responsibilities and behavior, skip internal minutiae.
The app owns running turns beyond a single WebSocket. assistant-threads
tracks approvals, live progress and replay of the latest turn.
assistant-protocol owns Rust and generated TS contracts. assistant-server
owns authenticated transport and drafts. assistant-chat separates history,
turn orchestration and inference. assistant-plugins owns tool execution.
The desktop owns presentation and offline edits. Recheck reconnect,
recovery, queue-edit and escape-stop for lifecycle changes. One turn at
a time. A full reload or process restart differs from socket recovery.

## Team

Main owns master, shared contracts, desktop tests and pushes. Agent 1 owns
threads in runvil-assistant-1, Agent 2 the loop in -2, Agent 3 UI in -3.
Worktrees synced to a0be00f. For Files, 1 owns listing and project grants,
2 owns preview.rs, 3 owns project-tree.ts and CSS. Mentions integrated.
Never stage stale snapshots, commit in a worktree or create branches.

## Queue after architectural prerequisites

Finish existing file workflows after the architectural pass. Then start
the 2 loop to 1 UI cycle. Deliver blocking UI first. Track landed outcomes.

1. Prioritize loop parity and context enrichment. Expand Runvil plugins,
   especially the MCP client and progressive discovery. Consult
   `../lean/crates-engine/runvil-engine/` read-only for discovery.
2. Extend the right panel from attachment previews to a folder view,
   approved project Markdown previews and diffs.

## Verified state

- `fc18646` landed composer `@` filename search. See `file-mentions`
  (ziuA, JRie, D1Hc, UiGW, I5dx). Listing-only Glob, 100 ms debounce.
  Sent references show path on hover/focus. Preserve raw Markdown for
  history and copy. See 509236 b4Sa and file-mentions.
  A reference never authorizes reading or sending file contents.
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
affected gesture, including desktop smoke. Use local fixtures, no live
provider calls. Full desktop suite for shared test infrastructure or
unclear scope, PRs, nightly, manual runs and portable ZIP. All 47 desktop
scenarios passed on ZIP `24d8748` in 385s. See `tools/build-portable.ps1`.

Push CI passed through `9ec5a38`. Check `a0be00f` and the sent references
commit. No PR at last check. Check runs and PR
feedback between local changes. Never wait for CI.

VibeLight ran at `fd16e28` (offset 100 from `7c15d22`). Next due at 150. Recount with `git rev-list --count 7c15d22..HEAD`.
Reproduce slow storage before changing startup.

## Runvil gaps for the owner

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
