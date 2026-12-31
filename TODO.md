# Working memory

## Active: retry after a tool without hiding prior effects

A user seeing a provider failure after a tool ran should retain the provider diagnosis and know that retry can repeat earlier effects. Record the explanation with the failure so reconnect shows the same guidance without executing anything.

Acceptance: warn only from execution evidence; invocation intent, a pending review or denial alone is insufficient. Preserve provider-only guidance and cancellation. Keep activity inspectable, retain the prompt, and require a fresh explicit review when retrying.

## Parallel assignments

- UI attention, worktree 1: native attention delivered; add Copy project path to Files with clipboard failure recovery.
- UI composer, worktree 2: cached model picker delivered; next searchable sent-prompt recall in the composer, preserving current attachments and unsent text until selection. Image incompatibility is blocked by the public descriptor conflating unknown with unsupported; the needed extension is recorded in GAPS.
- Agent/inference, worktree 3: explain that retry can repeat tool effects after a provider failure. Own timeline/recorded failure guidance and failure scenarios. Preserve provider-only and denied-only behavior, cancellation, and identical guidance on replay.
- Coordinator: review, shared tracking, integration, combined verification and delivery. Serialize desktop tests when native focus matters. Keep all workers on the consumed dependency revision; preserve concurrent work.

## Verified state and next action

All three existing detached worktrees are synced after each delivery while preserving in-flight edits. The 30-minute instruction refresh and feature-parity goal are active. Delivered feature balance this cycle: two UI, zero agent-loop. Pushing to the shared remote was rejected by automatic approval review; explicit user authorization is pending, so commits remain local.

The integrated UI changes pass Rust formatting, workspace Clippy/tests, UI checks and all 118 unit tests. The unchanged dependency graph passed its boundary check. All five combined cached-picker, catalog-reconnect, attention, Activity and smoke desktop checks pass. Local Unsloth Allow/Deny checks pass on the integrated desktop, with content present only after approval. Attention coverage verifies native API acceptance and synthetic return-focus handling, not an OS taskbar click. Recovery guidance passes focused Rust suites and four desktop cases; integrate, check input-limit behavior and repeat local live turns before committing it. Restricted execution caused startup/esbuild failures; approved unrestricted execution resolves them with isolated profiles.

## Ranked next opportunities

1. Deliver outcome-aware retry guidance after combined verification.
2. Complete searchable prompt recall and copying a project path from Files.
3. Recheck other substantive Codex workflows against pinned public APIs. Project status/diff and compacted-history resume remain blocked by the documented Runvil gaps; do not duplicate their mechanisms.

Keep the default profile untouched. Keep approval bypass visible, resolve pending and subsequent requests when enabled, and reset it on restart. Never persist grants. Respect excluded product areas and read-only sibling repositories.
