# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the rulebook, `CONTINUITY.md`, and this current handoff. Work on `master`; external repositories are read-only. Keep this file current at story transitions and handoffs.

## Active story

Complete project image previews in the Files panel. Clicking a PNG or JPEG shows a fitted image beside the chat, with the filename, Back to Files, and Reveal controls. Keep text, Markdown, and diff previews usable and preserve drafts when switching files or chats.

The generic Plugin API 0.16 cleanup and the first UI outcome, discoverable Files, are complete. Plugins own behavior, permission policy, and enforcement; Assistant provides generic integration and consent. Finish the second UI outcome before starting the independent-chat harness feature.

### Acceptance criteria

- PNG/JPEG files preview in the existing right-side panel; format comes from the bytes rather than the filename.
- Preserve Back, Reveal, draft contents, text/Markdown/diff previews, switching files/chats, and narrow-window behavior.
- Reads remain within the selected project and bounded to 1 MiB text or 4 MiB images. Missing, unsupported, oversized, and undecodable files produce useful errors with a way back.
- Previewing is local: no model request, tool invocation, or approval is caused by browsing.

### Team and next action

- Main owns orchestration, review, shared tracking, integration, combined verification, commits, pushes, and CI triage. Workers own implementation and test authoring in detached worktrees. Keep the main checkout clean until a tested handoff is ready to land.
- Worker 1 owns typed project preview reads and exports. Its four-file image backend is tested and ready.
- Worker 2 owns the image protocol, server transport, generated declarations, and listener tests. Its image handoff is tested and ready.
- Worker 3 owns the image viewer integration and desktop verification after the Files commit. Bring both backend snapshots into the verification worktree before that integration.
- Main runs combined/native checks in the designated verification worktree before landing. Serialize native desktop runs so tests do not compete for focus.

### Evidence and verification

- Generic consent supports Allow once, Deny, and a visible process-only Disable approvals until restart. Unfamiliar-plugin tests cover multiple requests, progress, and permitted fallback after denial. No permission persistence was added.
- Matched Core/API/plugins resolve without `runvil-engine` or `runvil-harness`. Bashkit/RAG and per-tool Host policy branches were removed; local file navigation remains.
- Cleanup passed workspace formatting, Clippy, Rust tests, generated-type drift checks, UI checks/unit tests, and relevant hidden desktop consent, lifecycle, project, navigation, output, and MCP tests.
- Two real desktop turns passed with `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF`: an approved read returned the requested line, and a denied read withheld it. Use `ASSISTANT_TEST_HIDDEN=1` for native checks.
- Files now has a visible header control and a useful no-project state. Cancel/failure preserve the draft, and successful project selection opens the tree while retaining the old draft. UI checks/unit tests, relevant desktop gestures, visual review, and workspace checks passed.
- CI standard-user smoke is blocked by WebView2 starting in Windows Session 0 without an interactive desktop. Local hidden checks pass. The runner needs a signed-in user session; do not add browser/bootstrap workarounds to Assistant.
- The installed Codex bundle and local source are available as references. Live automation of Codex was blocked by the desktop tool. Distinguish bundle/source evidence from observed UI behavior.

## Delivery sequence

1. Completed prerequisite: generic plugin invocation, consent, progress, and lifetime cleanup.
2. Completed UI outcome — discoverable Files button, useful no-project state, and existing right-side project browser.
3. UI outcome — complete file previews alongside chat, retaining source/Markdown/diff viewers and adding project images. Verify return to tree, switching files/chats, and draft preservation.
4. Harness outcome — independent active turn and replay per chat, replacing the registry-wide latest slot and global admission guard.
5. Continue two substantial UI outcomes for each harness outcome. Track completed outcomes here at handoff.

Current feature balance after the architectural prerequisite is one UI outcome delivered; image previews are the second before the next harness feature.

## Upstream gaps and deferred work

Record evidence in [runvil-gaps.md](runvil-gaps.md) and move to unblocked features. Durable journal independence, granular permission tokens, and missing public discovery APIs must not expand this cleanup into replacement infrastructure. Plugin-specific scratch work is superseded by generic integration. File history persistence and GitHub sign-in remain later work.

## Delivery checks

Follow the proportional verification rules in `AGENTS.md`. Integrated milestones run workspace formatting/lint/tests, UI checks/unit tests, relevant desktop gestures, and dependency boundary checks. Inference/tool/consent integration also requires the two configured live-model turns. Keep implementation with incomplete required checks uncommitted. Push tested commits and track CI without waiting to start independent work. Preserve Git rules and useful in-flight work.
