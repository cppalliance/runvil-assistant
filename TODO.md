# Working memory

## Paused after UI reorganization and architecture boundaries

The TypeScript client (`ui/src/`, `ui/unit/` and `ui/test/`) is now organized into
eight area subdirectories (`transport`, `shell`, `turns`, `composer`, `chats`,
`files`, `models` and `transcript`, plus `ui/test/live/` and `ui/test/container/`),
with `AGENTS.md` boundary charters across root, crates and UI directories and
ESLint enforcement isolating `@tauri-apps/*` inside `ui/src/shell/`. Do not start
new autonomous feature work or resume the continuous goal without an explicit
user instruction.

Workers are stopped and the thirty-minute instruction reminder is paused. The
coordinator's only remaining closeout actions are delivering the verified final
commit, synchronizing all checkouts, checking clean Git state and pausing the
goal. Git history and status are the source of truth for the final handoff.

## Delivered outcomes

Feature balance: thirty-eight UI, sixteen agent-loop outcomes.

Bookmarked turns can be marked beside original prompts and revisited from View
or the command palette at any width. The list belongs to the current chat and
keeps exact row identities. Cancellation preserves the reading position and
rich draft; stale entries explain the problem without redirecting. Bookmarks
remain window-local and clear on reload or close. The shared origin-restoration
owner also serves Go to turn.

Chat instructions are a durable current preference, independent of immutable
per-turn captures. Apply sends nothing. Running tools and steering retain the
original capture; queued turns capture current guidance when they start.
Clearing never resurrects historical guidance as the current preference.
Instruction-only drafts can persist; failed saves keep current local choices
and Retry saving saves the latest preference. Historical disclosures include
failed turns. Guidance stays user-role context and grants no permissions.

## Verification

Both features passed integrated Rust formatting, workspace Clippy with warnings
denied, workspace tests and desktop builds. The final instruction integration
passed UI type/lint/size checks, all 417 unit tests, eighteen combined native
scenarios and two actual local-model turns with approved and denied Read calls.
Those live turns retained original guidance after the future preference changed.
The earlier bookmark integration passed twelve combined native scenarios.
Normal and narrow layouts and fresh-reader documentation choices were reviewed.
Generated protocol checks and real-listener validation, save-failure and restart
coverage passed. No dependency changes were needed for chat instructions.

Local checks do not establish a released build. Exact-commit Actions checks have
returned no runs. Pushes to origin/master were authorized for this run. The
requested top-level AGENTS.md change was already delivered before closeout.

## Constraints and evidence limits for a future authorized session

Read AGENTS.md, CONTINUITY.md and applicable local instructions again after the
user's restructuring. Never create merge commits or topical branches. The user
allowed rebase for this closeout; all integration so far used fast-forward.
Other repositories remain read-only. Exclude Runvil Engine/Harness from the
entire dependency graph. Generic blocked mechanisms, including delegated-worker
lifecycle, are documented in GAPS.md; do not build private substitutes.

Shared storage status is not a receipt for one particular setting. Restart
restores only successfully saved preferences and eligible draft text, not rich
attachments, quoted passages or native Undo. Preserve exact identities, writer
leases and explicit recovery; never automatically resend or approve work.

Hidden native tests establish browser focus and visibility, not physical Windows
foreground focus. An earlier application shutdown deadline failure remains
unexplained; later focused and combined runs passed, without raising timeouts.

The unattended Docker GUI container and GTK Save cancellation/replacement were
verified earlier. Actual Windows chooser acceptance remains unverified; do not
repeat the stalled host Save dialog. Native attachment tests use fixtures.

The latest VibeLight checkpoint is not yet due for repetition. No next feature
is selected or authorized while paused.

## Codex parity Wave 1 (UI-only, queued)

Status: queued, not yet authorized to start. Do not begin until the user explicitly unpauses autonomous work or assigns a batch.

### Orchestrator loop

- Only the main orchestrator reads and edits `TODO.md`. Subagents never edit `TODO.md` or `../chat-gpt/`.
- Assign one unchecked item or non-overlapping batch per subagent, passing only its linked `../chat-gpt/spec/gap-audit/` file and matching `../chat-gpt/spec/codex-spec/` file (plus `tokens.css` for CSS).
- Treat an item as done only after the orchestrator verifies `npm run check --prefix ui`, `npm run test:unit --prefix ui`, and the focused scenario in `ui/test/` (plus a light/dark screenshot check for visual changes).
- Flip `[ ]` to `[x]` with a brief verified-state note; omit commit IDs, run counts, and local machine paths. If an item hits a missing server or protocol field, leave it `[ ]` and record `BLOCKED:` with the reason.
- When all Wave 1 items are `[x]`, collapse them into a short summary under `Delivered outcomes` and promote Wave 2 from `../chat-gpt/spec/assistant-vs-codex-gaps.md`.

### Batch 1 - Shell, tokens, motion, scrollbars, and toasts (`01-shell-and-design.md`)

- [ ] Expand `ui/src/app.css` tokens from `../chat-gpt/spec/codex-spec/tokens.css` (neutral dark surface/frame/text, alpha hairlines, radii, shadows, type, z-index, `<kbd>` pills).
- [ ] Eliminate dark-to-light boot flash via cached `data-theme` before first paint and replace raw `Connecting…` first frame with a clean startup loader.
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

- [ ] Show inline "Needs approval" and "Failed" indicators on expanded sidebar rows, add width-collapsing `Pin` / `•••` / `Archive` hover actions, 6px unread dot, translucent fill, ghost-hover selected fill, and 16px glass menus.
- [ ] Switch chat archiving to optimistic archive with an Undo toast using `setArchive` `false`, and fix the dead `Control+Shift+Delete` branch inside `menuFor`.
- [ ] Polish dialogs (16px/24px glass radii, autofocus `Delete` + `returnFocusTo` fallback, `renameDialog` pending/error state), add double-click inline rename on thread titles, and add resize-handle keyboard stepping (10px, Home/End) plus double-click reset.

### Batch 4 - Composer, model picker, right panel, file tree, and command palette (`03-composer.md`, `05-files-and-models.md`, `01-shell-and-design.md`)

- [ ] Add composer elevation shadow, inset dark hairline, `focus-visible` ring, single-line pill to multiline morph, 28px `.send` sizing, blocked-reason tooltip on disabled `#send`, and 640px compact breakpoint.
- [ ] Replace modal `<dialog id="picker">` with an anchored 254px/280px popover (16px radius, 316px list cap) with auto-loaded unified search.
- [ ] Align right panel chrome (persist panel/tree widths, 320px min width, 720px/960px breakpoints, 1px hairline resizer, 36px header) and code/diff styling (`var(--font-mono)` 12px/1.8, 1.5ch gutter, `color-mix` tints, clean filename + `+A`/`-D` header).
- [ ] Add per-extension file icons, sticky parent folders, 0.15s indent-guide transition, and 20x20px folder spinner in `ui/src/files/`.
- [ ] Upgrade command palette (group headings, icons, match bolding, Home/End, `<kbd>` pills, missing existing actions) and wire missing shortcuts (`Ctrl+G`/`Ctrl+Shift+G`/`Shift+F3`, `Ctrl+U`, `Ctrl+Shift+A`, macOS `metaKey` for `Ctrl+Shift+M`).
