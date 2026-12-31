# Working memory

## Active: record steering before the model can use it

A user steers a running turn with a queued instruction. Its consumption must be durably recorded before the next model request can use it, so later queue recovery can distinguish consumed text from unsent text.

Acceptance: reuse the existing durable Activity acknowledgment path for Steered. Storage failure, lost acknowledgment or Stop must prevent the next inference; successful commit permits it once. A public record proves recorded consumption, not provider execution. No wire/storage-format change or queue persistence in this prerequisite. Verify failure/success/cancellation, listener/native steering and configured local Allow/Deny.

## Parallel assignments

- UI attention, worktree 1: implement shared save-text native/UI operation and Save loaded chat as Markdown. Native dialog chooses the destination; suggestion is only a normalized basename. Public VFS owns atomic writing. Exact origin/window ACL, one active save, typed no-selection/failure/uncertain outcomes, explicit retry. Fifteen approved paths including titlebar startup policy; no Files menu edits.
- UI composer, worktree 2: Files Save a copy for exact text snapshots, using UI1's shared operation. Own file-options, index.html and focused unit/native fixtures only. Generation guards suppress stale status/focus; Copy/Find/draft remain independent. Six approved paths; shared save module is read-only.
- Agent/inference, worktree 3: six-path Steered durability prerequisite after cleanup sync. Queue persistence remains design-only: stable row submission identities, paused restore and inert uncertain references; no attachments/quotes or automatic sending. Usage provenance remains blocked in GAPS.
- Coordinator: review, integration, tracking and delivery. Serialize native windows, keep exclusive path ownership and preserve in-flight edits during fast-forward sync. Three workers remain active.

## Verified state and next action

Goal and 30-minute instruction refresh remain active. Delivered feature balance: nineteen UI, seven agent-loop. Keep all three workers active across handoffs. VibeLight is complete: nine small corrections, no signature/wire-format/runtime-policy change. Plugin DTO separation remains intentional and tested; admission representation ownership is deferred until a concrete second caller or transformation policy requires it. The in-memory TypeScript experiment proved omitted nested decoders escaped checking and the proposed guard catches them. Verified pushes to existing origin/master are authorized for this run. No Actions runs were visible at latest exact-SHA checks; local checks are not released builds.

VibeLight corrections pass full integrated Rust checks, generated-type drift, all 208 UI units and eight native deletion/interrupted-answer/idle-recovery scenarios. All eleven outlines received both local passes and the fresh workspace comparison. Follow-up documentation checks were informed, not fresh-reader tests. Generated outlines remain local. The user guide now covers Pause queue and completed-code reading.

Completed-answer code viewing passes integrated full Rust/UI checks, all 208 UI units and eight native scenarios. Exact parsed code opens in the existing Files snapshot reader with distinct same-language tabs, Find, wrap, Copy, full view and reopening. Draft/caret and replay survive; partial replies, progress and rich file previews stay inert. Snapshot labels never become paths. Extracted snapshot ownership avoids a Markdown/viewer cycle; screenshots reviewed.

Pause queue passes integrated full Rust/UI checks, all 205 UI units and three native scenarios. Waiting messages stay unsent through current completion until explicit Resume; newer draft/caret and exact order survive. Held Enter cannot change Pause into Resume. Approval, reconnect, denial and failed Resume remain conservative without Stop or implicit Decide. The frozen worker's configured local Allow/Deny passed and is reused; screenshot reviewed. Existing queue restart limits remain unchanged.

Individual excerpt removal passes integrated full Rust/UI checks, all 204 UI units and five distinct native scenarios. Duplicate excerpts are removed by exact position; stale individual/remove-all controls cannot act after a chat switch or return to the same array. Keyboard focus and held-Enter handoff preserve remaining context and the nonempty draft. Final removal saves/reloads plain text without another model request; sent excerpts stay read-only. The sole failing neighbor fixture attached before saved-project hydration; deterministic delayed startup reproduced it and a setup wait fixed it. Narrow screenshot and README reviewed.

Tool-output viewing passes integrated full Rust/UI checks, all 200 UI units and four native scenarios. An explicit action opens exact terminal public output as a Files snapshot with Find, wrap, Copy, full view and reopen. Draft/caret and current approval authority survive reading; replay restores the same text without another model/tool request. No output name becomes a path. Existing Files behavior may refresh an approved project's tree. Desktop/narrow screenshots reviewed.

Answer links pass integrated full Rust/UI checks, all 180 UI units and four native scenarios. Completed-answer HTTP/S destinations use scoped default-browser opening; Copy, failure/retry, drag selection, Find, quoting and restart preserve the draft. No eager resource loading or app navigation. Pointer-only tabindex removal preserves native selection and keyboard access; drag never opens. Desktop/narrow screenshots reviewed. Dependency graph retains Tauri versions and excludes Engine/Harness.

Ordinary link tests first verify IPC interception using an invalid URL, then intercept valid opens. Earlier owned loopback requests during a failed-interception diagnostic prove native transport, not intended-gesture success. The browser cleanup tool expired after a long stall; one owned test tab may remain. Do not repeat browser launches or inspect unrelated tabs. Final native gesture/failure checks use intercepted opening.

Project search passes full checks, 175 UI units and five native scenarios. Exact project IDs filter loaded chats while retaining query; cancel preserves draft/caret/attachment, Archive labels remain explicit, and selection causes no model request. Project quote labels pass the same gates and five native scenarios: approved paths distinguish same-named files, rendered excerpts omit guessed lines, attachments retain original names, and stale/failed reads cannot relabel old content.

Idle recovery passes full integrated Rust checks, generated drift/listeners, UI checks/all 198 units and nine distinct native scenarios. Configured local Allow/Deny turns passed; their unchanged behavior is reused after the focused UI save correction. Plain follow-up text survives restart without automatic sending; uncertain text remains a reference with explicit new-attempt controls. Reviews fixed identity loss through clear/retype/pre-recovery attachments, stale notices and missing saves after final context removal. Native tests observe actual Remember frames and reload after removing files/quotes. Archive/deletion guards and the separate 64-record cap preserve text. Only exact committed Input or guaranteed post-Input events clear matching recovery text. README describes scope and uncertainty; queues/attachments/steering remain excluded.

Earlier Archive, chat names/pins, image ordering, Files reading positions, Stop fragments, Find, expanded Message, tab closing and attachment Undo passed combined and native checks. Archive also passed configured local Allow/Deny turns. Saved public reference text is not authoritative model history; private checkpoints may already contain it. Fixture image success and live image rejection-to-text recovery passed, but the configured local deployment rejects images, so live vision success is unverified.

## Ranked next opportunities

1. Deliver the durable steering prerequisite, then safe idle queue recovery if its receipt/history reconciliation remains sound.
2. Deliver loaded-chat Markdown saving, then Files snapshot saving through the same native operation. Native dialog/overwrite acceptance is unverified until exercised in an isolated harness.
3. Current queues are not durable; do not imply the prerequisite alone changes that.
4. Keep documented public API gaps blocked: token-report provenance, journal fork, compacted-history resume, plural MCP readiness, model image capability and project status/diff. Missing token fields become zero before the public API; do not parse raw provider bodies or present those values as reported. Never duplicate Runvil internals.

Keep default profiles untouched; use isolated hidden tests. Touch copied source timestamps before Cargo builds to prevent stale bundled assets. Preserve external exit codes through PowerShell finally. Prior attention evidence is native API acceptance and synthetic focus, not an OS taskbar click. Never persist grants; approval bypass resets on restart. Respect excluded product areas and read-only sibling repositories.
