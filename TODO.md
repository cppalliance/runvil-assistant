# Working memory

## Active: inspect reported token usage for a whole turn

A user inspects a completed or interrupted turn and sees reported token usage across its model calls, including calls surrounding tools. Reconnect must not double-count reports, and a later failure must retain usage already reported.

Acceptance: use the pinned public Runvil TokenTotals accounting mechanism; verify its cache/reasoning semantics. Record immutable cumulative snapshots once per completed response and replace snapshots on replay. Expose reported versus completed calls and unavailable metadata. Preserve the current last-response context gauge. Never infer billing or turn a missing report into zero usage. Confirm exact shared contracts and ownership before implementation.

## Parallel assignments

- UI attention, worktree 1: answer links delivered. Next expose completed public tool output as an immutable Files snapshot using the existing viewer. Own activity-history and dedicated tool-output-view tests/fixture. No progress/private reconstruction, extra reads or tool reexecution.
- UI composer, worktree 2: quote paths delivered. Implement individual draft excerpt removal in quotes, composer-files, new quote-actions styles and dedicated tests. Preserve remaining order, text/caret and attachments; sent/history excerpts remain read-only. App stylesheet import waits explicit handoff.
- Agent/inference, worktree 3: idle recovery delivered. Prepare the per-turn usage contract and exact manifest, then implement after sync. Protocol/controller/renderer paths need explicit reservation; activity-history, quotes and composer-files stay UI-owned. Release app.css to UI2 after idle sync.
- Coordinator: review, integration, tracking and delivery. Serialize native windows, keep exclusive path ownership and preserve in-flight edits during fast-forward sync. Three workers remain active.

## Verified state and next action

Goal and 30-minute instruction refresh remain active. Delivered feature balance: sixteen UI, six agent-loop. Integrate verified independent UI work while the next backend outcome develops. Verified pushes to existing origin/master are authorized for this run. No Actions runs were visible at the latest exact-SHA checks; local checks are not released builds.

Answer links pass integrated full Rust/UI checks, all 180 UI units and four native scenarios. Completed-answer HTTP/S destinations use scoped default-browser opening; Copy, failure/retry, drag selection, Find, quoting and restart preserve the draft. No eager resource loading or app navigation. Pointer-only tabindex removal preserves native selection and keyboard access; drag never opens. Desktop/narrow screenshots reviewed. Dependency graph retains Tauri versions and excludes Engine/Harness.

Ordinary link tests first verify IPC interception using an invalid URL, then intercept valid opens. Earlier owned loopback requests during a failed-interception diagnostic prove native transport, not intended-gesture success. The browser cleanup tool expired after a long stall; one owned test tab may remain. Do not repeat browser launches or inspect unrelated tabs. Final native gesture/failure checks use intercepted opening.

Project search passes full checks, 175 UI units and five native scenarios. Exact project IDs filter loaded chats while retaining query; cancel preserves draft/caret/attachment, Archive labels remain explicit, and selection causes no model request. Project quote labels pass the same gates and five native scenarios: approved paths distinguish same-named files, rendered excerpts omit guessed lines, attachments retain original names, and stale/failed reads cannot relabel old content.

Idle recovery passes full integrated Rust checks, generated drift/listeners, UI checks/all 198 units and nine distinct native scenarios. Configured local Allow/Deny turns passed; their unchanged behavior is reused after the focused UI save correction. Plain follow-up text survives restart without automatic sending; uncertain text remains a reference with explicit new-attempt controls. Reviews fixed identity loss through clear/retype/pre-recovery attachments, stale notices and missing saves after final context removal. Native tests observe actual Remember frames and reload after removing files/quotes. Archive/deletion guards and the separate 64-record cap preserve text. Only exact committed Input or guaranteed post-Input events clear matching recovery text. README describes scope and uncertainty; queues/attachments/steering remain excluded.

Earlier Archive, chat names/pins, image ordering, Files reading positions, Stop fragments, Find, expanded Message, tab closing and attachment Undo passed combined and native checks. Archive also passed configured local Allow/Deny turns. Saved public reference text is not authoritative model history; private checkpoints may already contain it. Fixture image success and live image rejection-to-text recovery passed, but the configured local deployment rejects images, so live vision success is unverified.

## Ranked next opportunities

1. Implement reported per-turn usage with explicit incomplete reports and replay-safe snapshots.
2. Finish individual excerpt removal and completed tool-output viewing after independent verification.
3. Consider queue recovery only with sound consumption/steering semantics. Current queues are not durable.
4. Keep documented public API gaps blocked: journal fork, compacted-history resume, plural MCP readiness, model image capability and project status/diff. Never duplicate Runvil internals.

Keep default profiles untouched; use isolated hidden tests. Touch copied source timestamps before Cargo builds to prevent stale bundled assets. Preserve external exit codes through PowerShell finally. Prior attention evidence is native API acceptance and synthetic focus, not an OS taskbar click. Never persist grants; approval bypass resets on restart. Respect excluded product areas and read-only sibling repositories.
