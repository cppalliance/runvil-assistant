# Working memory

## Active: Codex parity Wave 1

The user explicitly resumed Wave 1. The goal and thirty-minute instruction
refresh are active. Keep three workers, one per existing detached worktree.
Workers implement and test; the coordinator owns TODO, review, integration,
combined verification and Git. Re-read changed root, family and area AGENTS.md
files at startup, handoff and scheduled refresh. Do not carry forward the old
line-count rule: declared module responsibility and local boundaries now govern.

The first user outcome is opening Assistant in the chosen appearance without a
wrong-theme flash, then reading streamed replies and identifying chats needing
attention. Deliver each independently verified outcome in a focused commit.
Wave 1 is UI-only; missing server/protocol support stays unchecked and BLOCKED.
Wave 2 is a later proposal, not authorization to expand this run.

## Exclusive assignments

- Worktree 1, shell/design: theme tokens, startup appearance/loading, motion and
  scrollbars. Own shell source/unit/window suites and shared app.css, index.html
  and app.ts. Coordinate token names with other workers. Prepare unified toast
  caller contracts read-only; migration waits for an explicit cross-area handoff.
- Worktree 2, transcript: formatted streaming answers, Markdown/code presentation
  and user bubbles in transcript and turns areas with mirrored tests. Preserve
  scroll position, partial answers, exact copies and existing recovery. Approval
  redesign is deferred until separately reviewed and sequenced.
- Worktree 3, chats: sidebar attention labels, hover/focus actions and unread/
  selected presentation in chats and mirrored tests. Preserve exact targets,
  approval authority and keyboard focus. Prepare archive Undo and the menu delete
  shortcut read-only until the first slice lands and toast coordination finishes.
- Worktree 3 additionally owns the shared history renderer fake, solely to model
  real row insertion and typed outcome changes. Other shared protocol, transport
  and root test harnesses remain unassigned. Hidden native runs are serialized.

## Verified state and next action

Repository and three worktrees started clean at the same head after the user's
reorganization and daemon/headless changes. Current baseline UI and repository architecture checks pass;
previous verification records are historical, not proof of this new baseline.
Sidebar attention and quick actions pass integrated lint, units, Rust milestone
checks, hidden keyboard/window scenarios and light/dark screenshot review.
Shell tokens, startup and motion pass worker verification and await integration.
Streaming rendering passes; Stop and restart regressions need diagnosis before
delivery. Native slot belongs to the focused streaming retry.
Fresh readers have predicted the initial theme, streaming and sidebar flows.
Workers must compare those predictions with implementation and resolve material
surprises before delivery. Acceptance includes focused failures/recovery,
keyboard behavior and light/dark screenshots at normal and narrow widths.

Delivered feature balance: thirty-nine UI, sixteen agent-loop.
Recent delivered features include window-local Bookmarked turns and durable chat
instructions with immutable per-turn captures. Preserve those contracts.

Use current read-only task specs and sibling Codex evidence. GAPS.md entries need
revalidation against the current Runvil pin before being relied on. Exclude
Engine/Harness throughout the dependency graph. Never create branches or merge
commits; the user authorized rebase for this resumed run. Keep verified pushes
and worktree synchronization current while preserving in-flight changes.

Hidden tests establish browser focus, not physical foreground focus. Use fixture
attachments and IPC interception; never reopen the stalled host Save dialog.
Shared saving status is not an individual change receipt. No automatic resends,
approvals or restoration of grants. Preserve exact identities and writer leases.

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

- [ ] Expand `ui/src/app.css` tokens from `../chat-gpt/spec/codex-spec/tokens.css` (neutral dark surface/frame/text, alpha hairlines, radii, shadows, type, z-index, `<kbd>` pills).
- [ ] Eliminate dark-to-light boot flash via cached `data-theme` before first paint and replace raw `Connecting…` first frame with a clean startup loader. BLOCKED in part: durable prepaint theme across random-origin relaunch needs a bootstrap asset/host appearance boundary beyond this UI-only wave; neutral startup presentation can proceed independently.
- [ ] Add transition/easing tokens, modal/popover motion, `prefers-reduced-motion` guards, and thin hover-revealed scrollbars.
- [ ] Merge the fragmented notice bars (`#copy-notice`, `#edit-notice`, `.window-notice`, `.save-text-notice`, `.web-link-notice`, `.archive-notice`) into one stacked toast container with hover pause, close button, and Undo slot.

### Batch 2 - Transcript, code blocks, activity rows, and approvals (`04-transcript-turns-approvals.md`)

- [ ] Render throttled Markdown during `preview` streaming in `ui/src/turns/turn-controller.ts` instead of raw plain text.
- [ ] Tighten code block frame (`var(--radius-md)`, `56.25cqw` max-height cap) and add syntax highlighting using `--codeblock-syntax-1` to `5`.
- [ ] Align Markdown typography (`h3`-`h6` hierarchy, `--markdown-space` rhythm, sticky `thead`, task lists, `0.92em` inline code pills).
- [ ] Align user bubble geometry (70% max-width, 22px radius, translucent `--alpha-05`/`--alpha-08` fill).
- [ ] Redesign approval card (elevated container, split button/menu hiding `Disable approvals until restart`, `@container` narrow stacking, `Enter`/`Escape` hotkeys, safe auto-focus, `<kbd>` pills).
- [ ] Polish activity rows (16px leading icons, 24px rail indent, 13px/12px scale, smooth chevron, stdout status footer, render existing `Output.durationMs`).

### Batch 3 - Sidebar, archive Undo, inline rename, and shortcuts (`02-chats-and-dialogs.md`)

- [x] Sidebar "Needs approval"/"Failed" labels, collapsing Pin/More/Archive actions, unread dots and glass menus; verified keyboard targets, reload outcomes and light/dark layouts.
- [ ] Switch chat archiving to optimistic archive with an Undo toast using `setArchive` `false`, and fix the dead `Control+Shift+Delete` branch inside `menuFor`.
- [ ] Polish dialogs (16px/24px glass radii, autofocus `Delete` + `returnFocusTo` fallback, `renameDialog` pending/error state), add double-click inline rename on thread titles, and add resize-handle keyboard stepping (10px, Home/End) plus double-click reset.

### Batch 4 - Composer, model picker, right panel, file tree, and command palette (`03-composer.md`, `05-files-and-models.md`, `01-shell-and-design.md`)

- [ ] Add composer elevation shadow, inset dark hairline, `focus-visible` ring, single-line pill to multiline morph, 28px `.send` sizing, blocked-reason tooltip on disabled `#send`, and 640px compact breakpoint.
- [ ] Replace modal `<dialog id="picker">` with an anchored 254px/280px popover (16px radius, 316px list cap) with auto-loaded unified search.
- [ ] Align right panel chrome (persist panel/tree widths, 320px min width, 720px/960px breakpoints, 1px hairline resizer, 36px header) and code/diff styling (`var(--font-mono)` 12px/1.8, 1.5ch gutter, `color-mix` tints, clean filename + `+A`/`-D` header).
- [ ] Add per-extension file icons, sticky parent folders, 0.15s indent-guide transition, and 20x20px folder spinner in `ui/src/files/`.
- [ ] Upgrade command palette (group headings, icons, match bolding, Home/End, `<kbd>` pills, missing existing actions) and wire missing shortcuts (`Ctrl+G`/`Ctrl+Shift+G`/`Shift+F3`, `Ctrl+U`, `Ctrl+Shift+A`, macOS `metaKey` for `Ctrl+Shift+M`).
