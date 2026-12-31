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
