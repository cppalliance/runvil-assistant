# Working memory

## Active: Codex parity Wave 1

Goal and thirty-minute instruction refresh are active. Current outcome: readable
streaming replies and reversible chat organization. Wave 1 is UI-only; preserve
missing backend guarantees as blockers. Only the coordinator reads/edits TODO,
reviews, integrates, verifies and commits. Workers implement in existing detached
worktrees. Instructions changed: reread root/family/area AGENTS at handoff and
refresh; module responsibilities replace the old file-size cap.

## Exclusive assignments

- Worktree 3 hosts the independent challenge after every API outline received
  caller-only and implementation passes; no Rust changes are authorized.
- Worktree 1: keyboard sidebar resizing and shared syntax colors; owns shell
  modules/tests and app.ts/app.css/index.html. Shared roots wait for integration.
  Dialog adoption waits for chats coordination; no chats state changes.
- Worktree 2: typography snapshot frozen; implement code framing/highlighting in
  transcript/turns and tests. Package manifests reserved only for its justified
  highlighter dependency; shared color tokens remain Worktree 1's responsibility.
- Worktree 3: archive Undo snapshot frozen; implement local inline rename and delete
  focus recovery in chats/tests. No individual save-confirmation promise. Sidebar
  resize belongs to Worktree 1. Rename work is held during the audit challenge.
- Protocol/transport/shared harnesses remain unassigned. Coordinator owns dependency
  snapshots and serializes hidden native runs; never invoke blocking host pickers.

## Verified state and next action

Delivered: sidebar attention/actions and shell tokens, neutral startup, motion and
scrollbars pass integrated checks and light/dark screenshots; commits are pushed,
CI results pending. Balance: forty-four UI, sixteen agent-loop outcomes.

Streaming passes integrated lint, units, Rust, native recovery and ordinary/denied
local CheapSeek turns. Verification used the matching existing Runvil binary with
disposable routing; the temporary daemon stopped and normal settings stayed intact.
Delivered shared notices and archive Undo pass lint, units, Rust checks, native
recovery and light/dark normal/narrow screenshots. Isolated Linux Save cancellation
and exact replacement pass after including icons in container build inputs.
Typography passes combined checks and light/dark normal/narrow screenshot review
after refreshing copied asset timestamps. Independent API reviews are complete;
reconcile the challenge and retain backend findings outside this UI-only wave.

Fresh-reader feedback requires deterministic toast action-removal/modal focus
recovery. Keep exact chat/turn identities, uncertain-outcome locks and explicit
retry; reconnect never resends or restores grants. Shared Storage status cannot
acknowledge one rename. Preserve queued drafts and exact interrupted-answer copies.

Use read-only task specs and sibling Codex; revalidate GAPS against the consumed
Runvil pin. No Engine/Harness dependencies, new branches or merge commits; user
allows rebase. Preserve in-flight edits while fast-forwarding delivered work.

## Codex parity Wave 1 (UI-only, active)

Status: authorized and in progress. Check items only after integrated verification.
### Orchestrator loop

- Only the main orchestrator reads and edits `TODO.md`. Subagents never edit `TODO.md` or `../chat-gpt/`.
- Report every item assignment and worker completion in the main chat: one sentence, at most thirty tokens. Keep ownership non-overlapping.
- Assign one unchecked item or non-overlapping batch per subagent, passing only its linked `../chat-gpt/spec/gap-audit/` file and matching `../chat-gpt/spec/codex-spec/` file (plus `tokens.css` for CSS).
- Treat an item as done only after the orchestrator verifies `npm run check --prefix ui`, `npm run test:unit --prefix ui`, and the focused scenario in `ui/test/` (plus a light/dark screenshot check for visual changes).
- Flip `[ ]` to `[x]` with a brief verified-state note; omit commit IDs, run counts, and local machine paths. If an item hits a missing server or protocol field, leave it `[ ]` and record `BLOCKED:` with the reason.
- When all Wave 1 items are `[x]`, collapse them into a short summary under `Delivered outcomes` and promote Wave 2 from `../chat-gpt/spec/assistant-vs-codex-gaps.md`.

### Batch 1 - Shell, tokens, motion, scrollbars, and toasts (`01-shell-and-design.md`)

- [x] Neutral surfaces, alpha hairlines, radii, shadows, type, shell layer tokens and keyboard pills; integrated theme/layout checks pass.
- [ ] Eliminate dark-to-light boot flash via cached `data-theme` before first paint and replace raw `Connecting…` first frame with a clean startup loader. BLOCKED in part: durable prepaint theme across random-origin relaunch needs a bootstrap asset/host appearance boundary beyond this UI-only wave; neutral startup presentation can proceed independently.
- [x] Transition/easing tokens, modal/popover motion, reduced-motion guards and hover/focus scrollbars; verified reduced-motion and forced-color behavior.
- [x] Shared notice stack pauses on hover/focus, preserves modal access and offers dismissal/retry/Undo; integrated desktop and container Save checks pass.

### Batch 2 - Transcript, code blocks, activity rows, and approvals (`04-transcript-turns-approvals.md`)

- [x] Frame-batched streaming Markdown preserves selection, scroll, exact copies and recovery; integrated fixtures and ordinary/denied local turns pass.
- [ ] Tighten code block frame (`var(--radius-md)`, `56.25cqw` max-height cap) and add syntax highlighting using `--codeblock-syntax-1` to `5`.
- [x] Markdown hierarchy, spacing, bounded keyboard-scrollable tables, sticky headers, read-only task lists and inline code; integrated rendering and exact-copy checks pass.
- [x] User bubbles use 70% width, 22px radius and theme-aware translucent fill; narrow long-text wrapping and both themes verified.
- [ ] Redesign approval card (elevated container, split button/menu hiding `Disable approvals until restart`, `@container` narrow stacking, `Enter`/`Escape` hotkeys, safe auto-focus, `<kbd>` pills).
- [ ] Polish activity rows (16px leading icons, 24px rail indent, 13px/12px scale, smooth chevron, stdout status footer, render existing `Output.durationMs`).

### Batch 3 - Sidebar, archive Undo, inline rename, and shortcuts (`02-chats-and-dialogs.md`)

- [x] Sidebar "Needs approval"/"Failed" labels, collapsing Pin/More/Archive actions, unread dots and glass menus; verified keyboard targets, reload outcomes and light/dark layouts.
- [x] Optimistic archive with captured Undo/View and menu Delete shortcut; verified receipt waits, uncertainty recovery, pinned-row restoration and keyboard confirmation.
- [ ] Polish dialogs (16px/24px glass radii, Delete autofocus/fallback), inline title rename and sidebar resize keys/reset. BLOCKED in part: per-rename pending/save-error needs a correlated receipt; shared Storage status cannot confirm one title change.

### Batch 4 - Composer, model picker, right panel, file tree, and command palette (`03-composer.md`, `05-files-and-models.md`, `01-shell-and-design.md`)

- [ ] Add composer elevation shadow, inset dark hairline, `focus-visible` ring, single-line pill to multiline morph, 28px `.send` sizing, blocked-reason tooltip on disabled `#send`, and 640px compact breakpoint.
- [ ] Replace modal `<dialog id="picker">` with an anchored 254px/280px popover (16px radius, 316px list cap) with auto-loaded unified search.
- [ ] Align right panel chrome (persist panel/tree widths, 320px min width, 720px/960px breakpoints, 1px hairline resizer, 36px header) and code/diff styling (`var(--font-mono)` 12px/1.8, 1.5ch gutter, `color-mix` tints, clean filename + `+A`/`-D` header).
- [ ] Add per-extension file icons, sticky parent folders, 0.15s indent-guide transition, and 20x20px folder spinner in `ui/src/files/`.
- [ ] Upgrade command palette (group headings, icons, match bolding, Home/End, `<kbd>` pills, missing existing actions) and wire missing shortcuts (`Ctrl+G`/`Ctrl+Shift+G`/`Shift+F3`, `Ctrl+U`, `Ctrl+Shift+A`, macOS `metaKey` for `Ctrl+Shift+M`).
