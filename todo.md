# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the rulebook, `CONTINUITY.md`, and this current handoff. Work on `master`; external repositories are read-only. Keep this file current at story transitions and handoffs.

## Active story

Adopt the matched Plugin API 0.16 dependencies and simplify Assistant's integration around generic invocation, consent, and progress. Plugins own behavior, permission policy, and enforcement. Assistant owns generic integration, the consent interaction, and conversation state.

The initial pending documentation checkpoint is committed. Execution is authorized. The working instructions now prioritize bounded cleanup followed by visible features.

### Acceptance criteria

- An unfamiliar plugin exposes and executes tools, requests permission, reports progress, and returns its result without a plugin-specific Host dispatch or approval branch.
- Generic cards render the supplied action, target, and details. Allow once and Deny work. Each permission question has its own identity within the invocation, including successive questions.
- Disable approvals until restart approves current/pending and subsequent requests across every chat in the process. The window shows the mode. The setting exists only in memory and resets at launch; no permission-persistence scaffolding.
- Stop, cancellation, and loss of an enabled reviewer deny pending requests. Reconnecting to live turn state preserves the original request. Progress remains distinct from final results.
- Application installations, conversation runs/packs, turn resources, and call callbacks have clear owners. Use Host ownership guarantees and remove redundant retention.
- Core/API/linked plugins are pinned together. The resolved graph excludes `runvil-engine` and `runvil-harness`.

### Team and next action

- Main owns orchestration, review, shared tracking, integration, combined verification, commits, pushes, and CI triage. Implementation and test authoring belong to workers; unfinished main-context edits have been transferred to their worktrees.
- Worker 1 owns plugin adapters, chat activity, dependency pins, architecture/README alignment, and the MCP desktop suite.
- Worker 2 owns consent protocol, thread state, server propagation, associated Rust tests, and the assigned project desktop suites.
- Worker 3 owns generic consent UI, unit tests, desktop/live-test migration outside the other workers' assigned suites, and subsequent Files UI work. Its source/unit changes are ready for integration; desktop migration continues.
- Work in the three detached worker checkouts on non-overlapping paths. Agree callback and wire shapes before implementation. Integrate and check the completed outcome, then stop cleanup.

### Evidence and verification

- Assistant has application plugin installations and conversation runs already. Current approval parsing and UI events are tool-specific and need replacement.
- Core/API 0.16 commits are retrievable upstream. Verify all selected pins together during dependency resolution.
- The previous baseline passed formatting, UI checks/unit tests, and chat/thread tests. Those results describe the baseline, not this implementation.
- Use the configured local model `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF` and hidden desktop mode for the two integration turns. Verify availability when running the gate.
- The installed Codex bundle and local source are available as references. Live automation of Codex was blocked by the desktop tool. Distinguish bundle/source evidence from observed UI behavior.

## Delivery sequence

1. Finish the generic plugin/consent cleanup and its focused and integrated checks.
2. UI outcome — discoverable Files button and dependable right-side project browser. Existing tree, filter, and keyboard behavior are implemented; finish the normal window interaction and useful unavailable/loading/error states.
3. UI outcome — complete file previews alongside chat, retaining source/Markdown/diff viewers and adding project images. Verify return to tree, switching files/chats, and draft preservation.
4. Harness outcome — independent active turn and replay per chat, replacing the registry-wide latest slot and global admission guard.
5. Continue two substantial UI outcomes for each harness outcome. Track completed outcomes here at handoff.

Current feature balance after the architectural prerequisite is two UI outcomes due before the next harness feature.

## Upstream gaps and deferred work

Record evidence in [runvil-gaps.md](runvil-gaps.md) and move to unblocked features. Durable journal independence, granular permission tokens, and missing public discovery APIs must not expand this cleanup into replacement infrastructure. Plugin-specific scratch work is superseded by generic integration. File history persistence and GitHub sign-in remain later work.

## Delivery checks

Follow the proportional verification rules in `AGENTS.md`. Integrated milestones run workspace formatting/lint/tests, UI checks/unit tests, relevant desktop gestures, and dependency boundary checks. Inference/tool/consent integration also requires the two configured live-model turns. Keep implementation with incomplete required checks uncommitted. Push tested commits and track CI without waiting to start independent work. Preserve Git rules and useful in-flight work.
