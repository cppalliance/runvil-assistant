# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the rulebook, `CONTINUITY.md`, and this current handoff. Work on `master`; external repositories are read-only. Keep this file current at story transitions and handoffs.

**Desktop UI verification runs locally. Do not depend on the CI runner for it.** Keep required hidden desktop scenarios, portable-package verification, and configured real-model turns local. CI retains headless UI checks/unit tests, Rust checks/tests, dependency checks, and builds.

## Active story

Assistant's public-repository runner hardening is complete. Public pull requests execute on GitHub-hosted machines. The separate GHA runner accepts only the trusted master-branch manual UI workflow through a verified server-side runner-group restriction; labels alone are not access control.

Verified: read-only default token, Actions PR approvals disabled, approval required for all external contributors, enforced full-SHA action pins, no Assistant access to the shared unrestricted runner group, and a restricted organization-level UI runner registration. Both hosted CI and the hidden native smoke passed. Manual runner diagnostics supplement required local desktop verification. The companion audit of other Runvil repositories is read-only; do not change their files or settings.

The approved delivery sequence is complete: generic Plugin API 0.16 cleanup, discoverable Files, project image previews, then independent chats. Plugins own behavior, permission policy, and enforcement; Assistant provides generic integration and consent. The next delivery cycle starts with two substantial UI outcomes.

### Verified behavior

- A and B run concurrently; a second active turn in the same chat still rejects. Stop, steering, decisions, drafts, and queued follow-ups affect only their exact chat and turn.
- One socket carries keyed turn events. Reconnect/reload restores each turn independently without resubmission or re-execution, preserving the selected chat and unrelated drafts.
- Each chat retains its latest replay until its next accepted turn or deletion. Deleting an idle chat and stopping A do not disturb B. Shutdown cleans up every task.
- Sidebar activity and approvals reflect each chat; Files remains responsive. Disable approvals stays process-wide and memory-only.
- Up to 64 turns can run concurrently; completed chats do not consume that capacity. Recovery keys and Stop retry markers contain no prompts, outputs, or permission choices.

### Team and next action

- Main owns orchestration, review, shared tracking, integration, combined verification, commits, pushes, and CI triage. Workers own implementation and test authoring in detached worktrees. Keep the main checkout clean until a tested handoff is ready to land.
- Workers delivered the hosted CI workflow, operational migration script, and restricted manual smoke workflow with independent reviews. Main integrated and verified them. The follow-up audit is split across organization applications, organization plugins, and personal Runvil repositories without repository mutations.
- Main runs combined/native checks in the designated verification worktree before landing. Serialize native desktop runs so tests do not compete for focus.
- Next action: report the read-only audit without changing the other repositories. Before further product implementation, re-rank the next two UI outcomes; do not start another harness expansion first.

### Evidence and verification

- Generic consent supports Allow once, Deny, and a visible process-only Disable approvals until restart. Unfamiliar-plugin tests cover multiple requests, progress, and permitted fallback after denial. No permission persistence was added.
- Matched Core/API/plugins resolve without `runvil-engine` or `runvil-harness`. Bashkit/RAG and per-tool Host policy branches were removed; local file navigation remains.
- Cleanup passed workspace formatting, Clippy, Rust tests, generated-type drift checks, UI checks/unit tests, and relevant hidden desktop consent, lifecycle, project, navigation, output, and MCP tests.
- Two real desktop turns passed with `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF`: an approved read returned the requested line, and a denied read withheld it. Use `ASSISTANT_TEST_HIDDEN=1` for native checks.
- Files uses a compact icon-only header button matching the user's reference, with a Files tooltip, accessible name, and Ctrl+Alt+B shortcut. The no-project state, cancel/failure draft preservation, and tree navigation remain intact. UI checks/unit tests, local desktop gestures, and visual review passed.
- Image previews passed workspace checks, UI checks/unit tests, listener byte-preservation tests, and desktop PNG/JPEG, narrow layout, error, navigation, stale-decode, and draft checks. Text/Markdown/diff regressions pass. Reads remain project-scoped and bounded to 1 MiB text or 4 MiB images, with no model call or approval.
- Independent chats passed workspace formatting/Clippy/tests, generated-type checks, UI checks/unit tests, relevant desktop regressions, and both configured real-model consent turns. Native scenarios cover equal turn IDs, concurrent approvals, independent Stop/queues, one chat finishing while another streams, multi-chat reconnect/reload, and edits or selection changes during delayed recovery.
- Regular CI does not install WebView2 or launch desktop tests. The unused CI desktop wrapper was removed; local UI and portable-package verification remain intact. The manual trusted smoke is an optional diagnostic.
- Public CI uses GitHub-hosted Windows, pinned actions, and no persisted checkout credentials. Repository defaults are read-only with Actions PR approvals disabled; all external contributors still require approval. Full-SHA pins are enforced, and Assistant no longer has access to the shared unrestricted runner group.
- The supplemental manual UI smoke accepts only master and no inputs, checks the standard GHA desktop session before checkout, and uses the dispatch's exact commit. Independent workflow review, YAML and PowerShell parsing passed. The native smoke passed on the migrated organization runner in its restricted group. GHA starts through an interactive, unelevated logon task; no automatic sign-in or password storage was configured, and temporary migration tokens were deleted.
- The installed Codex bundle and local source are available as references. Live automation of Codex was blocked by the desktop tool. Distinguish bundle/source evidence from observed UI behavior.

## Delivery sequence

1. Completed prerequisite: generic plugin invocation, consent, progress, and lifetime cleanup.
2. Completed UI outcome — discoverable Files button, useful no-project state, and existing right-side project browser.
3. Completed UI outcome — project PNG/JPEG previews alongside chat, retaining source/Markdown/diff viewers, tree navigation, and drafts.
4. Completed harness outcome — independent active turn and replay per chat, replacing the registry-wide latest slot and global admission guard.
5. Continue two substantial UI outcomes for each harness outcome. Track completed outcomes here at handoff.

Current feature balance after the architectural prerequisite is two UI outcomes and one harness outcome delivered. The next pair should improve visible window controls or workflows, using Codex as a guide and existing Runvil services.

## Upstream gaps and deferred work

Record evidence in [runvil-gaps.md](runvil-gaps.md) and move to unblocked features. Durable journal independence, granular permission tokens, and missing public discovery APIs must not expand this cleanup into replacement infrastructure. Plugin-specific scratch work is superseded by generic integration. File history persistence and GitHub sign-in remain later work.

## Delivery checks

Follow the proportional verification rules in `AGENTS.md`. Integrated milestones run workspace formatting/lint/tests, UI checks/unit tests, relevant desktop gestures, and dependency boundary checks. Inference/tool/consent integration also requires the two configured live-model turns. Keep implementation with incomplete required checks uncommitted. Push tested commits and track CI without waiting to start independent work. Preserve Git rules and useful in-flight work.
