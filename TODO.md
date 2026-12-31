# Working memory

## Active: preserve unread reminders across restarts

Mark a chat unread while drafting elsewhere, restart and find the reminder in Activity or next-unread navigation. A stale Read must not erase a newer completion or reminder. Persist explicit writes through the existing profile owner, keep replay/restoration from acknowledging content, and show confirmed, pending and uncertain outcomes without silently retrying. Implement coordinated backend and UI controller, then wire callers and verify restart, concurrency and failure paths.

## Parallel assignments

- UI, worktree 1: batch attachment removal is delivered. Prepare durable-unread caller wiring and visibility policy; begin implementation after final scope approval. No controller, decoder or generated-protocol ownership.
- UI, worktree 2: implement the approved durable-unread controller, socket decoder and their unit tests. Latest explicit action owns one dismissible notice; each chat allows one outstanding write. Overlapping batches skip busy chats, and reconciliation confirms current state without claiming a lost request succeeded. Coordinate generated types with the backend worker and callers with UI1.
- Agent/inference, worktree 3: implement the approved backend-only unread manifest around the existing profile writer and cached terminal heads. Expected write failures discard candidates; unexpected writer exit makes state unavailable. No speculative recovery subsystem or new store. Preserve deletion rollback and retry behavior. Own Rust and generated protocol only.
- Coordinator owns tracking, review, integration, verification and Git. Maintain three active workers, serialize native Windows runs, preserve in-flight work during fast-forward sync, and rotate finished slots into genuinely fresh readers when required.

## Verified state and next action

Goal and instruction reminder remain active. Delivered balance: thirty-two UI, eleven agent-loop. Verified pushes to origin/master are authorized. Exact-commit Actions checks have returned no runs; local checks do not establish a released build. The requested top-level AGENTS edit is already committed and pushed.

Remove all attachments uses the existing latest-removal Undo owner and restores exact objects, order and sharing modes while preserving newer text edits, selection, quotes, Plugins and instructions. Loading, failed, stale and locked actions are guarded; existing lifecycle expiry remains. Full integrated Rust/UI and native bulk/Undo/image-order/smoke checks passed. Normal and narrow screenshots were reviewed; at narrow widths the attachment area scrolls. The corrected guide passed a fresh reader. Native tests use fixture files, never the host picker.

Incomplete replies now preserve recognized token-limit/content-filter reasons with their existing durable answer event. Unknown provider labels never escape; older omissions become generic guidance. Tooltip/accessible description explains explicit follow-up or Resume; filtered committed text remains in context, unlike reference fragments. Full integrated Rust/drift/listener/UI, native completion/failure/restart and actual local Allow/Deny passed. Rich drafts remain intact live; existing persistence still excludes idle drafts with queued rows. Narrow layout reviewed and corrected guide passed a clean retest.

Matching-turn search now lists one result per matching loaded turn. Visible turn numbers lead captions, remaining readable with a long project name under narrow clipping. Exact row/chat checks preserve stale-choice recovery without redirecting to another match; generic stale option clicks cannot retarget. Full integrated Rust/UI and final native search/Return/palette/recall/catalog/smoke checks pass. Narrow assertions run even without screenshot output. Fresh-reader guide passed; archive restoration retains its existing asynchronous ownership.

Show in chat reveals the exact sent snapshot origin, closes Find, opens only necessary folds and leaves them open. Current tab, snapshot, owner and chat identities are checked again on selection and deferred scrolling. It preserves the draft, tab and preview offsets; narrow/full Files hides to reveal chat. Project previews and unsent attachments omit the action. Full integrated Rust/UI and native source/options/Find/smoke checks pass; wide/full/narrow screenshots and the fresh-reader-tested guide were reviewed.

Cancel edit restores the previous rich draft through the existing FollowUps owner, retaining files, passages, Plugins and caret. Original queue rows return beside surviving neighbors unless this window received exact steering-consumption confirmation. Idle queues remain paused. Offline cancellation cannot know unobserved actions in another window; reconnect and review saved-message notices before Resume. Full integrated Rust/UI and native Cancel/edit/menu/smoke checks pass. Normal/narrow screenshots and revised clean-reader guide passed. Ctrl+Z retains its original text-undo semantics; held Enter cannot submit the restored draft.

Enable approvals is delivered: the existing disabled banner enables future reviews only when all chats are idle, or succeeds harmlessly if already enabled. Server admission lock rejects stale busy requests. Authoritative mode owns confirmation; null success alone does not release pending. Reconnect never replays. Full integrated Rust/drift/listener/UI, native consent/history scenarios and actual local Allow/Deny passed. Rich drafts and paused queues survive; narrow styling and guide reader checked.

Recent verified UI deliveries include Find return, Copy last completed answer, tab cycling, next unread chat, completed-answer Files, history Reconnect guidance, plaintext queue recovery and bulk turn-activity controls. Their integrated and relevant native checks passed. Clipboard scenarios stub writes; Copy-last stale refresh clears query and requires explicit reselection. Failed project preview retries by clicking its selected tab. Find return restores offsets after disclosure cleanup; resizing can change visible text. History failure fixtures inject a public error after a stored turn, not a physical disk fault.

One native close previously hit the actual application shutdown deadline. Focused and subsequent combined runs passed; the cause remains unexplained. The narrow Playwright close-click race guard retains listener shutdown and exit-zero assertions. Do not claim the real deadline fixed or increase timeouts. If it recurs, collect temporary elapsed markers through HTTP drain, socket drain, thread cleanup and draft-writer finish before changing runtime behavior.

Unattended Docker GUI smoke and actual GTK Save cancellation/replacement passed with exact bytes and no extra requests. Read-only source, isolated display/profile, bounded waits and artifacts are established. Named test container remains stopped for inspection. Actual Windows chooser acceptance is unverified: do not repeat stalled host Save dialogs. Normal cleanup removes the synthetic profile; hard termination can leave it in the named volume.

Latest VibeLight checkpoint covered all crates and architecture. Generated reports stay local; the next fifty-commit checkpoint is not yet due. Reuse successful checks unless changes or failures justify repeating them.

## Ranked next opportunities

1. Deliver durable unread reminders with acknowledged terminal frontiers, revision-bound actions and profile-write acknowledgment. Missing receipts with terminal history initially mean unread; restore/replay never creates an acknowledgment. Visibility loss cancels undispatched opening intent. Keep latest-gesture feedback and one outstanding write per chat; no unbounded feedback history. Existing public journal primitives suffice. Backend/controller implementation is approved; caller wiring follows the final visibility decision.
2. Re-rank the remaining standalone UI workflows after unread delivery, using observed Codex behavior and existing public capabilities.
3. Keep generic API gaps blocked: token provenance, journal fork, compacted-history resume, plural MCP readiness, model image capability and project status/diff. Do not parse private provider bodies, duplicate Runvil internals or change sibling repositories.

Use hidden isolated tests and restore environment values/exit codes. Touch copied source timestamps before Cargo builds. No merge commits or new branches. Other repositories are read-only; exclude Engine/Harness from the entire dependency graph and respect excluded product areas.
