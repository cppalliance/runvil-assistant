# Working memory

## Active: send an image without placeholder text

A user attaches a screenshot and sends it with an empty Message field. Preserve the exact image on provider rejection, permit explicit text recovery, and support queued image-only messages without empty recall entries or misleading copy controls.

Acceptance: validated image blocks preserve order and existing limits, blank text-only input remains rejected, and queue/edit/reload/Stop behavior remains coherent. The configured local deployment rejects both image-only and image-plus-text via public Model.infer while text works; report that limitation honestly rather than claiming live vision success.

## Parallel assignments

- UI attention, worktree 1: Activity search/status filters are integrated and verified, awaiting their separate feature commit. Build Find across collapsed public tool output in Find-owned files and dedicated tests; reveal only the active match and retain manual disclosure choices. Native verification is in progress.
- UI composer, worktree 2: image-only Send is frozen and under combined verification. Build expanded Message editing using the same textarea, preserving Undo/caret and attachments. Own expansion module/style/tests, narrow composer/markup/style hooks and app navigation hooks that restore the transcript before approval, Find or message navigation.
- Agent/inference, worktree 3: interrupted failed responses are delivered as bounded saved-reference fragments. Next preserve received public text after explicit Stop without changing terminal Stop, private checkpoints, queue pause or Answer-won races. A dedicated Stop test is prepared; begin core changes only after the current feature sync.
- Coordinator: review, tracking, integration, combined checks and delivery. Serialize native windows, preserve exclusive ownership and in-flight work. Forking, plural MCP readiness and model image-capability distinctions remain blocked by documented public API gaps.

## Verified state and next action

The goal and 30-minute instruction refresh are active. Three existing detached worktrees are synced after deliveries. Delivered feature balance: four UI, two agent-loop. The user authorized pushes of verified commits to existing origin/master for this run. Earlier pushes were accepted; no Actions runs were visible at the latest check.

Integrated Activity and failure recovery passed full Rust checks, protocol drift, real-listener coverage, dependency boundary inspection, UI checks and eight desktop scenarios. Final lost-terminal-frame correction passed its focused reconnect/reload/restart/copy/retry scenario in the worker; exact code is integrated and all 135 UI units pass. Required local Unsloth Allow/Deny turns passed on the recovery implementation. The only new dependency edge is an existing journal crate used by server tests; no Engine/Harness packages occur.

Image-only Send passed input/listener and four worker desktop cases. Combined full Rust and UI checks pass; next run combined image desktop cases, live image rejection-to-text recovery and local Allow/Deny turns. Keep image code uncommitted until these complete. Activity can ship independently using its completed checks. Keep provider bodies and private reasoning out of public recovery records; saved reference text never replaces authoritative checkpoints.

## Ranked next opportunities

1. Deliver Activity filtering and image-only Send after their required checks.
2. Finish collapsed-output Find and expanded Message editing with actual window navigation checks.
3. Preserve public text after explicit Stop; verify completion races and unchanged follow-up context.
4. Recheck substantive Codex workflows against pinned public APIs. Do not duplicate blocked project status/diff, compacted-history resume or journal fork machinery.

Keep the default profile untouched and use isolated hidden tests. Preserve external exit codes through PowerShell finally blocks. Prior attention coverage is native API acceptance and synthetic focus, not an OS taskbar click. Never persist grants; approval bypass resets on restart. Respect excluded product areas and read-only sibling repositories.
