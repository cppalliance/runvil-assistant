# Working memory

## Active: Codex parity Wave 1

Goal and thirty-minute instruction refresh are active. Current outcome: sidebar
activity rows, composer presentation and consistent dialogs. Wave 1 is UI-only. Coordinator owns TODO,
review, integration and delivery; workers implement in detached worktrees. Reread
root/family/area AGENTS at handoff; responsibility replaces the old file-size cap.

## Exclusive assignments

- Worktree 1: composer presentation, disabled-send explanations and responsive
  input shape; owns composer source/tests and composer markup in index.html.
  Verified sidebar resizing is integrated; other shared roots remain frozen.
- Worktree 2: activity-row presentation and existing execution durations in turns
  source/tests; preserve reported outcomes, output identity and approval policy.
- Worktree 3: dialog surfaces in shell/chats CSS and focused visual tests.
  Local inline rename and delete focus passed integrated verification.
  Native runs are serialized: dialog verification, then composer and approvals.
- Protocol/transport and other shared harnesses remain unassigned. Coordinator owns dependency
  snapshots and serializes hidden native runs; never invoke blocking host pickers.

## Verified state and next action

Delivered commits are pushed; CI results pending. Balance: forty-eight UI, sixteen
agent-loop outcomes. Sidebar attention/actions, shell appearance/startup/motion,
scrollbars, notices, archive Undo, typography, sidebar resizing and bounded code highlighting pass
integrated checks/screenshots. Highlighting preserves exact Copy/Files snapshots,
uses explicit languages and inert nodes, and leaves previews/oversized code plain.

Streaming also passes ordinary/denied local CheapSeek turns with disposable
routing; the temporary daemon stopped. Linux Save cancellation/exact replacement
pass after adding icons to container inputs. Refresh copied source timestamps
before building embedded UI. Worktrees are fast-forwarded with edits preserved.
Independent API reviews and challenge are complete;
retain backend retry, cache, persistence and checker findings outside this wave.
Open audit decisions concern profile fallback, journal trust and unseen MCP
configuration round trips; no speculative fixes or permanent instruction edits.

Verified resizing supports keyboard reset and cancelled drags with focus recovery;
preserve the Files panel's content allowance and width after viewport clamps.
Keep exact chat/turn identities, uncertain-outcome locks and explicit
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
- [x] Compact bounded code frames and five-color highlighting; integrated controls, inert rendering, exact snapshots, fallbacks and both-theme layouts pass.
- [x] Markdown hierarchy, spacing, bounded keyboard-scrollable tables, sticky headers, read-only task lists and inline code; integrated rendering and exact-copy checks pass.
- [x] User bubbles use 70% width, 22px radius and theme-aware translucent fill; narrow long-text wrapping and both themes verified.
- [ ] Redesign approval card (elevated container, split button/menu hiding `Disable approvals until restart`, `@container` narrow stacking, `Enter`/`Escape` hotkeys, safe auto-focus, `<kbd>` pills).
- [x] Activity icons, rails, type, chevrons and outcome/duration footer; integrated real completed/failed/declined results, exact snapshots and both-theme layouts pass.

### Batch 3 - Sidebar, archive Undo, inline rename, and shortcuts (`02-chats-and-dialogs.md`)

- [x] Sidebar "Needs approval"/"Failed" labels, collapsing Pin/More/Archive actions, unread dots and glass menus; verified keyboard targets, reload outcomes and light/dark layouts.
- [x] Optimistic archive with captured Undo/View and menu Delete shortcut; verified receipt waits, uncertainty recovery, pinned-row restoration and keyboard confirmation.
- [x] Sidebar resizing supports keyboard bounds/reset, cancelled drags, remembered width and opaque narrow overlays; integrated Files and both-theme checks pass.
- [x] Local inline rename and Delete focus recovery; integrated validation, cancellation, held-key and uncertain-deletion checks pass.
- [ ] Polish dialog surfaces (16px/24px glass radii); native visual verification pending.
- [ ] Per-rename pending/save-error. BLOCKED: needs a correlated receipt; shared Storage status cannot confirm one title change.

### Batch 4 - Composer, model picker, right panel, file tree, and command palette (`03-composer.md`, `05-files-and-models.md`, `01-shell-and-design.md`)

- [ ] Add composer elevation shadow, inset dark hairline, `focus-visible` ring, single-line pill to multiline morph, 28px `.send` sizing, blocked-reason tooltip on disabled `#send`, and 640px compact breakpoint.
- [ ] Replace modal `<dialog id="picker">` with an anchored 254px/280px popover (16px radius, 316px list cap) with auto-loaded unified search.
- [ ] Align right panel chrome (persist panel/tree widths, 320px min width, 720px/960px breakpoints, 1px hairline resizer, 36px header) and code/diff styling (`var(--font-mono)` 12px/1.8, 1.5ch gutter, `color-mix` tints, clean filename + `+A`/`-D` header).
- [ ] Add per-extension file icons, sticky parent folders, 0.15s indent-guide transition, and 20x20px folder spinner in `ui/src/files/`.
- [ ] Upgrade command palette (group headings, icons, match bolding, Home/End, `<kbd>` pills, missing existing actions) and wire missing shortcuts (`Ctrl+G`/`Ctrl+Shift+G`/`Shift+F3`, `Ctrl+U`, `Ctrl+Shift+A`, macOS `metaKey` for `Ctrl+Shift+M`).
