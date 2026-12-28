# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), applicable language rulebooks, [AGENTS.md](AGENTS.md) and this file. Hourly refresh reads the API rulebook, CONTINUITY.md and this handoff. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and synchronizes. Canonical upstream master pushes are authorized. Never create branches or merge commits. Other repositories are read-only.

**Keep going after verified checkpoints.** Land tested units promptly; track CI in background. Test locally with serialized hidden WebViews, never wait for the Windows runner. Native fixture launches need normal local execution outside the tool sandbox and ASSISTANT_TEST_HIDDEN=1, not Windows administrator. Main authors no implementation or tests.

## Active story

Multiple file-preview tabs and whole-window Zoom, using existing services. Fresh-reader review resolved close-neighbor selection, freshness, shortcut precedence and failure feedback. API proposals approved within this scope.

Tabs sit above the left preview; tree and dividers stay mounted. A then B adds/selects tabs; same project/path selects existing. Project tabs reread current bytes through existing preview requests, including clicking the active tab to retry. Keep visible read errors, no separate preview cache. Closing inactive preserves active; closing active selects right neighbor, otherwise left. Last close collapses and resets full view. Hiding preserves tabs; different chat/project releases them; same-chat return from full view preserves them. Attachment tabs retain original snapshot identity and release with their owner; never resolve filenames against disk. Preserve existing keyboard closing and attachment reopening. Defer editing, reorder, pinning, persistence and prefetch.

Zoom uses Tauri setZoom through one window owner, View menu and Ctrl-plus/minus/zero. Range 50-200%, steps 10%, default 100%. Image dialog retains its local zoom shortcuts; preserve Ctrl+1, composition and modal behavior. Acknowledge only successful native changes. Failure notice with Retry/Reset stays visible in full Files. Reset on reload/relaunch; unknown startup disables steps until reset succeeds. Serialize latest requested scale without obsolete failures replacing newer success. No saved preference, extra settings or storage framework. Grant only zoom to the existing exact-origin window capability; no competing native hotkey owner.

## Exclusive workers

- Worktree 1, journal_review: tabs. Owns file-viewer.ts, project-browser.ts, file-pane-resize.ts if needed, new file-tabs module/CSS and dedicated tests. One active renderer and existing stale-request guards; do not cancel directory listings on every tab switch. Requests exact markup/import changes from worker 2; no overlapping edits.
- Worktree 2, next_ui_review: Zoom and shared wiring. Owns app.ts, shortcuts.ts, menus.ts, index.html, app.css, new zoom module/CSS, native main.rs only for scoped permission, dedicated tests. Applies worker 1 markup/import requests. Read Rust rulebook before Rust edits.
- Worktree 3, file_controls_review: independent tabs/zoom native tests and combined verification/captures, no production. Existing fixtures only. Final handoffs frozen; native slot released and all test windows closed. Duplicate text attachment filenames are already rejected within a draft; test identity with project and attachment sharing a name, then removal/replacement.
- Main: docs/tracker, review, integration, checks, commits/pushes/CI and safe synchronization. Copy frozen handoffs; verify overlapping content before advancing detached indexes. Keep TS files within size limit.

## Last verified state

Full-view Files and Quick open are committed and pushed; all worktrees synchronized clean before this story. UI checks/units, Rust format/all-target/all-feature Clippy/workspace tests/build pass. Native full view, Ctrl+P, width restoration, stale project search, picker recovery, Files/filter/reveal, chat search and palette passed. Draft/approval identity and zero consequential commands verified. Desktop dark/light and narrow captures inspected. Fixed narrow picker regression: explicit chat selection reveals chat, project-picker completion preserves Files. Affected suites passed again. CI passed for that delivered pair.

Earlier message-content search, Copy turn, Activity, Settings, two-pane Files, command palette and generic plugin selection are landed/verified with passing CI. Installed metadata drives plugins; null means all, empty means none; turns/queues capture choices. Existing draft/history persistence boundaries remain. Actual-model Allow once/Deny passed. No grants or approval mode persist.

## Acceptance and next action

Reviewed and copied the tested combined snapshot. UI checks and 63 unit tests, Rust format/all-target/all-feature Clippy/workspace tests/build pass. All relevant native scenarios pass, including fresh/stale/deleted previews, snapshot rebinding, reverse reopen history, close-neighbor behavior, real native zoom through 200%, reset/reload, image shortcut precedence, draft/approval identity and no consequential commands. Five older tests now assert surviving tabs before their original final-close/focus checks. Inspected full native 200%, dark/light and narrow captures. The ordinary screenshot helper crops nondefault native zoom; direct CDP capture supplies the complete image. No inference/protocol/dependency changes; prior actual-model verification remains applicable. Land, push and sync this pair, then rank the next supported user-visible outcomes. Do not wait for CI.
## Boundaries

Finish this pair before expanding scope. Terminal remains deferred on documented cross-turn cancellation and trusted-helper gaps; canonical Core/SDK/Terminal APIs unchanged. No Host session/sandbox workaround. Broad visible work first; two UI outcomes per harness outcome. Palette plus chooser delivered that pair over generic plugin selection; do not invent harness work to occupy a slot. Integrate Runvil, record blocked actions/APIs/evidence in [runvil-gaps.md](runvil-gaps.md), move on. Never runvil-engine/runvil-harness even transitively; runvil-engine-types allowed, runvil-harness-journal prohibited. One runvil-journal per chat. Plugins own behavior/policy/enforcement/resources; Host generic. Allow once, Deny and memory-only Disable approvals until restart remain. Codex is guidance, independent implementation; ignore design/reserve.
