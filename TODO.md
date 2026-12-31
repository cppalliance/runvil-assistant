# Working memory

## Active: return to background work safely

A user leaving Assistant should receive native attention when a turn finishes or needs approval, return to Activity, and choose the correct chat without changing its decision or losing another draft. Existing Activity selection already preserves this boundary. Native attention is missing.

Acceptance: coalesce repeated events, avoid stealing focus, clear attention on return, preserve usable Activity after native failure, and never approve or cancel through a notification. Verify unit behavior and the hidden desktop gesture before delivery.

## Parallel assignments

- UI attention, worktree 1: attention feature is verified and awaiting delivery; next add Copy project path to Files with clipboard failure recovery.
- UI composer, worktree 2: cached model picker delivered; next searchable sent-prompt recall in the composer, preserving current attachments and unsent text until selection. Image incompatibility is blocked by the public descriptor conflating unknown with unsupported; the needed extension is recorded in GAPS.
- Agent/inference, worktree 3: explain that retry can repeat tool effects after a provider failure. Own timeline/recorded failure guidance and failure scenarios. Preserve provider-only and denied-only behavior, cancellation, and identical guidance on replay.
- Coordinator: review, shared tracking, integration, combined verification and delivery. Serialize desktop tests when native focus matters. Keep all workers on the consumed dependency revision; preserve concurrent work.

## Verified state and next action

All three existing detached worktrees started aligned with the current dependency update. The 30-minute instruction refresh and feature-parity goal are active. Delivered feature balance this cycle: one UI, zero agent-loop; attention is the second UI outcome pending delivery.

The integrated UI changes pass Rust formatting, workspace Clippy/tests, UI checks and all 118 unit tests. The unchanged dependency graph passed its boundary check. Cached-picker, catalog-reconnect and smoke desktop checks pass; attention and Activity desktop checks pass separately. Recovery pacing passes with one dispatch. Local Unsloth Allow/Deny checks both pass, with content present only after approval. Restricted execution caused the earlier startup/esbuild failures; approved unrestricted execution resolves them with isolated profiles. Run combined desktop checks and repeat real-model turns after the backend change; keep affected features uncommitted until verified.

## Ranked next opportunities

1. Deliver attention, then outcome-aware retry guidance after combined verification.
2. Complete searchable prompt recall and copying a project path from Files.
3. Recheck other substantive Codex workflows against pinned public APIs. Project status/diff and compacted-history resume remain blocked by the documented Runvil gaps; do not duplicate their mechanisms.

Keep the default profile untouched. Keep approval bypass visible, resolve pending and subsequent requests when enabled, and reset it on restart. Never persist grants. Respect excluded product areas and read-only sibling repositories.
