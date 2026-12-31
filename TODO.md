# Working memory

## Active: archive finished chats and restore them explicitly

A user archives an idle finished chat, finds it later in Archived chats or search, and explicitly restores and opens it without running the model. Keep active work and unsent drafts visible.

Acceptance: server-owned ID membership survives restart without moving journals; late Remember cannot overwrite it. Serialize archive with admission, reject active work, and distinguish in-memory acceptance from disk-save failure with retry. Client eligibility requires history and no draft/attachments/quotes/queue. Late restore acceptance updates membership without stealing focus after dismissal.

## Parallel assignments

- UI attention, worktree 1: own Archive frontend: new controller/modal/style/tests, chat-list/sidebar/search/shortcuts integration, narrow app forwarding, storage warning wording and style import. Shared edits begin after expansion sync; no protocol or backend files. Park rows without breaking project/pinned pagination; label archived search results explicitly.
- UI composer, worktree 2: expanded Message editing delivered. Files tab Close/Close others/Close to right is frozen and worker-verified in tab-owned files/tests. Investigate explicit Undo attachment removal next, preserving native text Undo and keeping attachment bytes ephemeral.
- Agent/inference, worktree 3: Stop fragment recovery is delivered. Next own Archive protocol/server membership using the existing leased metadata writer, separate from Remember snapshots. Serialize active-work checks with admission, reconcile membership on reconnect, and expose accepted-in-memory versus unsaved status honestly. Shared archive implementation begins after Stop sync.
- Coordinator: review, tracking, integration, combined checks and delivery. Serialize native windows, preserve exclusive ownership and in-flight work. Forking, plural MCP readiness and model image-capability distinctions remain blocked by documented public API gaps.

## Verified state and next action

The goal and 30-minute instruction refresh are active. Three existing detached worktrees are synced after deliveries. Delivered feature balance: eight UI, three agent-loop. The user authorized pushes of verified commits to existing origin/master for this run. Earlier pushes were accepted; no Actions runs were visible at the latest check.

Integrated Stop recovery, collapsed-output Find and expanded Message editing pass full Rust checks, protocol drift/real-listener coverage, UI checks/all 142 units, thirteen combined window scenarios and local Unsloth Allow/Deny turns. A lost terminal event after the durable fragment preserves text and copy controls. Actual Stop keeps its terminal meaning, existing completion races remain authoritative, and same-window draft/queue state survives reconnect. The only new dependency edge is an existing journal crate used by server tests; no Engine/Harness packages occur.

Image-only Send passed combined full Rust/UI checks, four desktop cases, the final interrupted-response reconnect test, live image rejection-to-text recovery and local Allow/Deny turns. The configured local deployment rejects images independently of blank text; live vision success remains unverified. Find and expansion are delivered with combined navigation coverage and reviewed screenshots. Tab bulk-close passed its worker checks and six window cases; integrate next. Keep provider bodies and private reasoning out of public recovery records; saved reference text never replaces authoritative checkpoints.

## Ranked next opportunities

1. Integrate tab bulk-close and build Archive across confirmed metadata, UI and real-listener/window tests.
2. Add Undo attachment removal if it fits existing selection ownership; keep memory bounded and never restore into a different draft.
3. Preserve idle follow-up text and queues after terminal-turn reload. Current draftSnapshot excludes chats with history and releaseTurn drops recovery identity; this preexisting limitation is documented and kept separate from Stop fragment recovery.
4. Finish Files tab bulk-close actions and recheck substantive Codex workflows against pinned public APIs. Do not duplicate blocked project status/diff, compacted-history resume or journal fork machinery.

Keep the default profile untouched and use isolated hidden tests. Preserve external exit codes through PowerShell finally blocks. Prior attention coverage is native API acceptance and synthetic focus, not an OS taskbar click. Never persist grants; approval bypass resets on restart. Respect excluded product areas and read-only sibling repositories.
