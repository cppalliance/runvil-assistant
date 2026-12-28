# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the rulebook, `CONTINUITY.md`, and this current handoff. Work on `master`; external repositories are read-only. Keep this file current at story transitions and handoffs.

## Active story

Make Files immediately discoverable in the window. A user can open the right-side panel from the header, choose a project from a useful empty state, and browse or preview files without losing the draft. Reuse the existing tree, filter, refresh, reveal, keyboard, and narrow-window behavior.

The generic Plugin API 0.16 cleanup is complete. Plugins own behavior, permission policy, and enforcement; Assistant provides generic invocation, consent, progress, and conversation state. Stop architectural expansion and deliver the two agreed UI outcomes next.

### Acceptance criteria

- The header has an always-visible, labeled Files control with the existing keyboard shortcut.
- Without a project, opening Files shows a useful empty state and Open project action using the existing folder picker.
- Canceling or failing to open a project preserves the panel and draft; successful selection opens the existing file tree.
- Tree, filter, refresh, reveal, attachment previews, close/reopen, and narrow-window focus remain usable.
- Follow with PNG/JPEG project previews in the same panel, preserving Back, Reveal, draft contents, and local-only browsing.

### Team and next action

- Main owns orchestration, review, shared tracking, integration, combined verification, commits, pushes, and CI triage. Workers own implementation and test authoring in detached worktrees. Keep the main checkout clean until a tested handoff is ready to land.
- Synchronize the completed cleanup to all three workers before assigning the next exclusive paths.
- Worker 3's Files control/empty-state proposal is ready. Worker 2's bounded project-image preview API proposal is ready. Split concrete implementation and verification between the three workers without overlapping files.
- Main runs combined/native checks in the designated verification worktree before landing. Serialize native desktop runs so tests do not compete for focus.

### Evidence and verification

- Generic consent supports Allow once, Deny, and a visible process-only Disable approvals until restart. Unfamiliar-plugin tests cover multiple requests, progress, and permitted fallback after denial. No permission persistence was added.
- Matched Core/API/plugins resolve without `runvil-engine` or `runvil-harness`. Bashkit/RAG and per-tool Host policy branches were removed; local file navigation remains.
- Cleanup passed workspace formatting, Clippy, Rust tests, generated-type drift checks, UI checks/unit tests, and relevant hidden desktop consent, lifecycle, project, navigation, output, and MCP tests.
- Two real desktop turns passed with `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF`: an approved read returned the requested line, and a denied read withheld it. Use `ASSISTANT_TEST_HIDDEN=1` for native checks.
- CI standard-user smoke is blocked by WebView2 starting in Windows Session 0 without an interactive desktop. Local hidden checks pass. The runner needs a signed-in user session; do not add browser/bootstrap workarounds to Assistant.
- The installed Codex bundle and local source are available as references. Live automation of Codex was blocked by the desktop tool. Distinguish bundle/source evidence from observed UI behavior.

## Delivery sequence

1. Completed prerequisite: generic plugin invocation, consent, progress, and lifetime cleanup.
2. UI outcome — discoverable Files button and dependable right-side project browser. Existing tree, filter, and keyboard behavior are implemented; finish the normal window interaction and useful unavailable/loading/error states.
3. UI outcome — complete file previews alongside chat, retaining source/Markdown/diff viewers and adding project images. Verify return to tree, switching files/chats, and draft preservation.
4. Harness outcome — independent active turn and replay per chat, replacing the registry-wide latest slot and global admission guard.
5. Continue two substantial UI outcomes for each harness outcome. Track completed outcomes here at handoff.

Current feature balance after the architectural prerequisite is two UI outcomes due before the next harness feature.

## Upstream gaps and deferred work

Record evidence in [runvil-gaps.md](runvil-gaps.md) and move to unblocked features. Durable journal independence, granular permission tokens, and missing public discovery APIs must not expand this cleanup into replacement infrastructure. Plugin-specific scratch work is superseded by generic integration. File history persistence and GitHub sign-in remain later work.

## Delivery checks

Follow the proportional verification rules in `AGENTS.md`. Integrated milestones run workspace formatting/lint/tests, UI checks/unit tests, relevant desktop gestures, and dependency boundary checks. Inference/tool/consent integration also requires the two configured live-model turns. Keep implementation with incomplete required checks uncommitted. Push tested commits and track CI without waiting to start independent work. Preserve Git rules and useful in-flight work.
