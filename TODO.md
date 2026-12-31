# Working memory

## Active: preserve completed chat names and pins

A user renames and pins a completed chat, restarts Assistant, and finds the same name, pin and history. Archive and restore retain those settings without running the model. Unnamed conversations keep their original prompt-derived label.

Acceptance: explicit historical ChatSettings alongside unsent Drafts.items in the existing leased snapshot. Retain unseen Ready settings before history hydration and the first automatic Remember. Omit default settings, reject invalid/duplicate IDs atomically, scrub confirmed deletions, and retain existing saving failure/retry behavior. Do not use empty drafts as metadata records.

## Parallel assignments

- UI attention, worktree 1: after Archive sync, own ChatSettings frontend: new metadata owner/unit tests, chat-list/draft-storage hooks and composer unit fixtures. Retain unseen settings during history hydration; apply before sidebar placement and forget confirmed deletion. Preserve same-window edits on reconnect.
- UI composer, worktree 2: Image ordering and Files reading positions delivered. Selection-to-Find owns find.ts, dedicated tests, the existing collapsed-Find unit fixture API, and a narrow shortcuts.ts/unit gate. Allow Find through only the passive quote toolbar; retain native selection while hiding it. Seed only an eligible single-line visible selection in the current search surface; preserve remembered query otherwise.
- Agent/inference, worktree 3: after Archive sync, own ChatSettings protocol/server drafts, generated types/validator, connection/plugin Ready fixtures, dedicated listener tests and prepared chat-settings native regression. Existing snapshot budget includes settings; folders/archive keep their separate reserve. No journal, Threads or dependency changes needed.
- Coordinator: review, tracking, integration, combined checks and delivery. Serialize native windows, preserve exclusive ownership and in-flight work. Forking, plural MCP readiness and model image-capability distinctions remain blocked by documented public API gaps.

## Verified state and next action

The goal and 30-minute instruction refresh are active. Three existing detached worktrees are synced after deliveries. Delivered feature balance: twelve UI, four agent-loop. Prioritize historical-chat metadata next while integrating verified independent UI work. The user authorized pushes of verified commits to existing origin/master for this run. Earlier pushes were accepted; no Actions runs were visible at the latest exact-SHA check.

Archive passes full Rust checks, protocol drift and real-listener tests, full UI checks/all 161 units, eight distinct native scenarios and local Unsloth Allow/Deny turns. Native coverage verifies project/pin counts, explicit restore/search, restart, late acknowledgment without focus theft, unsaved membership/retry, running-turn/approval rejection and existing navigation. Desktop/narrow screenshots reviewed. The window regression now checks exact control-bearing terminal rows including the previously delivered Stop fragment. Test cleanup and screenshot environment issues were corrected; no product workaround was needed.

Image ordering passes integrated full Rust/UI checks, all 164 UI units and five native scenarios covering keyboard movement, exact image order at the provider fixture, clipboard availability and attachment Undo. Narrow menu screenshot reviewed. It swaps only image slots and keeps text editing independent.

Files reading positions pass integrated full Rust/UI checks, all 169 UI units and five native scenarios. Source/rendered offsets survive tab switches and actual toggles, Find and reopen; project reads remain fresh, read failures retain prior position, and shorter files clamp. Snapshot keys are weak; project offset storage is bounded and contains no file bytes.

Integrated Stop recovery, collapsed-output Find and expanded Message editing pass full Rust checks, protocol drift/real-listener coverage, UI checks/all 142 units, thirteen combined window scenarios and local Unsloth Allow/Deny turns. A lost terminal event after the durable fragment preserves text and copy controls. Actual Stop keeps its terminal meaning, existing completion races remain authoritative, and same-window draft/queue state survives reconnect. The only new dependency edge is an existing journal crate used by server tests; no Engine/Harness packages occur.

Image-only Send passed combined full Rust/UI checks, four desktop cases, the final interrupted-response reconnect test, live image rejection-to-text recovery and local Allow/Deny turns. The configured local deployment rejects images independently of blank text; live vision success remains unverified. Find and expansion have combined navigation coverage and reviewed screenshots. Tab bulk-close passed integrated full Rust/UI checks and six window cases, including snapshot identity, fresh project reads, reopen order and native zoom. Keep provider bodies and private reasoning out of public recovery records; saved reference text never replaces authoritative checkpoints.

## Ranked next opportunities

1. Implement historical ChatSettings across explicit wire, retained frontend map and restart/listener verification.
2. Integrate selection-to-Find after metadata and validation. Undo passed integrated full Rust/UI and eight window scenarios, including expanded editing, paste, images and queued-draft transitions.
3. Preserve idle follow-up text and queues after terminal-turn reload. Current draftSnapshot excludes chats with history and releaseTurn drops recovery identity; this preexisting limitation is documented and kept separate from Stop fragment recovery.
4. Idle text additionally needs stable submission identity so a stale pre-Send snapshot cannot resurrect admitted text. Do not duplicate blocked project status/diff, compacted-history resume or journal fork machinery.

Keep the default profile untouched and use isolated hidden tests. Preserve external exit codes through PowerShell finally blocks. Prior attention coverage is native API acceptance and synthetic focus, not an OS taskbar click. Never persist grants; approval bypass resets on restart. Respect excluded product areas and read-only sibling repositories.
