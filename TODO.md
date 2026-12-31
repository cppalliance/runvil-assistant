# Working memory

## Active: preserve idle follow-up text across reload

A user writes a follow-up after a turn ends, reloads or restarts, and finds that unsent text without an automatic model request. A stale snapshot from before Send must not resurrect consumed work.

Acceptance: preassigned submission identity through the existing leased snapshot; reconcile public journal receipts under the admission lock. Distinguish consumed identity from visible input, retain uncertain text and require an explicit new attempt. Preserve newer edits and original labels/settings. Initially exclude queue, attachment and steering persistence. A direct submission retains its identity through clearing/retyping or attachment selection so stale text cannot reappear after that Send.

## Parallel assignments

- UI attention, worktree 1: answer links delivered. Next expose completed public tool output as an immutable Files snapshot using the existing viewer. Own activity-history and dedicated tool-output-view tests/fixture. No progress/private reconstruction, extra reads or tool reexecution.
- UI composer, worktree 2: quote paths delivered. Implement individual draft excerpt removal in quotes, composer-files, new quote-actions styles and dedicated tests. Preserve remaining order, text/caret and attachments; sent/history excerpts remain read-only. App stylesheet import waits explicit handoff.
- Agent/inference, worktree 3: idle recovery backend and UI owner/hooks/tests. Backend and focused UI checks pass; complete app wiring after answer-link sync, then full checks, native restart/recovery and local Allow/Deny turns. Own app.ts/app.css during this handoff, then release stylesheet to UI2. Ready recovery matches one captured snapshot; socket success and Failed are not admission evidence.
- Coordinator: review, integration, tracking and delivery. Serialize native windows, keep exclusive path ownership and preserve in-flight edits during fast-forward sync. Three workers remain active.

## Verified state and next action

Goal and 30-minute instruction refresh remain active. Delivered feature balance: sixteen UI, five agent-loop. Prioritize idle recovery now that its app wiring dependency is delivered. Verified pushes to existing origin/master are authorized for this run. No Actions runs were visible at the latest exact-SHA checks; local checks are not released builds.

Answer links pass integrated full Rust/UI checks, all 180 UI units and four native scenarios. Completed-answer HTTP/S destinations use scoped default-browser opening; Copy, failure/retry, drag selection, Find, quoting and restart preserve the draft. No eager resource loading or app navigation. Pointer-only tabindex removal preserves native selection and keyboard access; drag never opens. Desktop/narrow screenshots reviewed. Dependency graph retains Tauri versions and excludes Engine/Harness.

Ordinary link tests first verify IPC interception using an invalid URL, then intercept valid opens. Earlier owned loopback requests during a failed-interception diagnostic prove native transport, not intended-gesture success. The browser cleanup tool expired after a long stall; one owned test tab may remain. Do not repeat browser launches or inspect unrelated tabs. Final native gesture/failure checks use intercepted opening.

Project search passes full checks, 175 UI units and five native scenarios. Exact project IDs filter loaded chats while retaining query; cancel preserves draft/caret/attachment, Archive labels remain explicit, and selection causes no model request. Project quote labels pass the same gates and five native scenarios: approved paths distinguish same-named files, rendered excerpts omit guessed lines, attachments retain original names, and stale/failed reads cannot relabel old content.

Idle recovery's backend, generated drift and listener tests pass. Independent UI reviews fixed stale uncertainty notices and identity loss when clearing/retyping or adding an attachment before recovery settled. One owner preserves raw uncertain text, blocks overwrite by newer drafts, respects Archive/deletion and warns on the separate 64-record limit without dropping text. Live evidence clears only an exact committed Input or guaranteed post-Input event. Full integrated verification is still required before committing.

Earlier Archive, chat names/pins, image ordering, Files reading positions, Stop fragments, Find, expanded Message, tab closing and attachment Undo passed combined and native checks. Archive also passed configured local Allow/Deny turns. Saved public reference text is not authoritative model history; private checkpoints may already contain it. Fixture image success and live image rejection-to-text recovery passed, but the configured local deployment rejects images, so live vision success is unverified.

## Ranked next opportunities

1. Deliver idle follow-up recovery with no automatic replay and explicit uncertain-text retry.
2. Finish individual excerpt removal and completed tool-output viewing after independent verification.
3. Consider queue recovery only with sound consumption/steering semantics. Current queues are not durable.
4. Keep documented public API gaps blocked: journal fork, compacted-history resume, plural MCP readiness, model image capability and project status/diff. Never duplicate Runvil internals.

Keep default profiles untouched; use isolated hidden tests. Touch copied source timestamps before Cargo builds to prevent stale bundled assets. Preserve external exit codes through PowerShell finally. Prior attention evidence is native API acceptance and synthetic focus, not an OS taskbar click. Never persist grants; approval bypass resets on restart. Respect excluded product areas and read-only sibling repositories.
