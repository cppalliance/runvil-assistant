# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), applicable language rulebooks, [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the API rulebook, CONTINUITY.md and this handoff. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and synchronizes. Verified pushes to canonical upstream master are authorized. Never create topical branches or merge commits. Other repositories are read-only.

**Keep going after verified checkpoints.** Land tested units promptly and track CI in the background. Test locally with hidden WebViews; serialize native runs. Never wait for the Windows runner to establish UI behavior. Main authors no implementation or tests.

## Active story

Make Files easier to inspect and navigate: full-width Files view and Quick open project file. Reuse the existing viewer, tree filter and file search. No second picker, index, storage service or new backend.

- Files header Enter full view / Exit full view and Ctrl+Shift+F toggle full workspace beside the sidebar. Hidden Files opens in full view. Keep preview left, tree right and the inner divider usable; hide/disable the outer divider. Restore the saved split pixel width, clamped to the available window.
- Collapsing with the Files toggle preserves mode and DOM. Closing the tab through its close control, Escape or Ctrl+W resets mode. Restart resets mode. Preserve preview/tree scroll, draft and approval identity; pending approvals stay reachable through existing chat selection.
- Ctrl+P, File menu and palette Search project files open Files in its current mode and focus/select the existing filename filter. Keep current preview until a file is activated. Type, ArrowDown, Enter previews exactly the selected path. No matches means no activation. Existing loading/failure status remains.
- Escape in a nonempty filter clears the query and preserves preview; empty filter follows existing close behavior. No project shows the existing choose-project state; after choosing, Ctrl+P focuses the filter. No new deferred intent flow. Stale results after project changes cannot open another project's file.
- Shortcut handlers respect dialogs, IME and repeats. These controls issue no model, tool, consent or Stop commands.

## Exclusive workers

- Worktree 1: full view and shared wiring. Owns file-viewer.ts, file-pane-resize.ts, index.html, shortcuts.ts, menus.ts, app.css, app.ts selection wiring, dedicated full-view CSS and tests. Exposes viewer.search() using worker 2's browser.search(). Coordinates contracts directly.
- Worktree 2: Quick open internals. Owns project-tree.ts, project-browser.ts and dedicated quick-open tests. Exposes search():void through tree and browser to focus/select the existing filter. No edits to worker 1's shared paths.
- Worktree 3: independent new files-controls native tests and combined verification/captures. Fresh-reader review identified collapse versus close, no-match, no-project, resizing and approval reachability questions; the active contract above resolves them. Production edits belong to workers 1 and 2.
- Main: shared docs/tracker, review, combined checks, commit/push/CI, safe synchronization. Copy only frozen reviewed handoffs; preserve in-flight work. All handoffs are frozen. Native verification is complete, the slot is released, and all test windows are closed.

## Last verified state

Message-content chat search and Copy turn as Markdown are committed and pushed; worktrees synchronized clean before starting this story. Rust formatting, all-target/all-feature Clippy, workspace tests, desktop build, UI checks/units and all relevant native scenarios passed. Desktop/narrow dark/light captures inspected. Search/copy preserve drafts and pending approval identities, issue no consequential commands, exclude private/provisional content and restore identical completed-turn Markdown after restart. CI passed for that delivered pair; it remains supplementary to local verification.

Earlier Activity, Settings, two-pane resizable Files, command palette and generic per-chat/per-turn plugin selection are landed and verified. Plugin metadata comes from installed local/MCP plugins; null means all, empty means none. Sent/queued choices are captured. Existing draft/history persistence boundaries apply; unsent changes on used chats stay window-local until Send. MCP resources remain conversation-owned. Both actual-model Allow once/Deny turns passed. Never persist grants or approval mode.

## Next action and checks

Production is reviewed and copied from the tested combined snapshot. UI checks and units, Rust format/Clippy/workspace tests/build pass. Native full-view, quick-open, project change/picker, Files resize/filter/reveal, chat search and palette interactions pass. A real narrow-window regression was fixed by distinguishing explicit chat selection (reveal chat) from project-picker completion (preserve open Files); affected suites passed again. Independent checks preserve draft and approval identity and send no consequential commands. Desktop dark/light and narrow captures were inspected. Land, push and synchronize this completed pair, then begin tabs and Zoom with exclusive ownership. No inference/dependency change planned, so reuse prior actual-model checks. Land, push and sync promptly, then choose the next unblocked visible outcome. Check rolling CI without waiting.

## Boundaries and ranked backlog

1. Deliver this Files controls pair; next candidates are multi-file preview tabs and whole-window Zoom. Read-only prep found both use existing services. Tabs should keep one renderer and reread project files on activation, retaining attachment snapshot identity; defer caches/persistence/reorder. Zoom should use the native WebView API through one owner, preserve image-specific shortcuts and remain window-local. A fresh reader reviewed these proposed interactions; settle failure feedback and tab-close selection before implementation.
2. Terminal remains deferred on documented cross-turn cancellation and trusted-helper gaps. Canonical Core/SDK/Terminal APIs are unchanged; no Host sessions/sandbox workaround or dependency update.

Broad visible outcomes first, two UI features per harness outcome. Palette plus chooser already delivered the pair over generic plugin selection; do not invent harness work to occupy a slot. Integrate Runvil services; record blocked interactions/APIs/evidence in [runvil-gaps.md](runvil-gaps.md) and move on. Never use runvil-engine or runvil-harness, even transitively. runvil-engine-types is allowed; runvil-harness-journal is not. One independent runvil-journal per chat. Plugins own behavior, permission policy, enforcement and resources; Host integration stays generic. Allow once, Deny and process-memory Disable approvals until restart remain. Use Codex as guidance with independent implementation; ignore design/reserve.
