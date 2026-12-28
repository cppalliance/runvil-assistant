# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [rust-rulebook.md](../tools-public/rulebooks/rust-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the rulebook, `CONTINUITY.md`, and this handoff. Work on `master`; other repositories are read-only. Main owns orchestration, review, shared tracking, integration, verification, commits, pushes, and CI. Three workers own implementation and tests in detached worktrees.

**Desktop UI verification runs locally. Do not depend on the CI runner for it.** The restricted manual native smoke is supplemental.

## Active story

The dependency review is complete. The user now authorizes a substantial removal-focused cleanup: replace Assistant-owned machinery with existing Runvil services wherever they cover the responsibility. Follow both linked rulebooks. Keep one journal per conversation, preserve generic plugin ownership, and remove superseded machinery rather than layering new abstractions over it.

Acceptance: simplify MCP ownership, use independent journal services for durable responsibilities, preserve exact turn/consent/cancellation semantics, run focused and combined checks plus local native/model tests, and keep all three worktrees synchronized after tested commits. Record genuine upstream gaps instead of compensating frameworks.

### Review findings

- Direct dependency pins already match canonical upstream heads. The resolved Assistant normal graph excludes `runvil-engine` and `runvil-harness`; `runvil-engine-types` is allowed. Other repositories remain untouched. The optional terminal clone has divergent local/upstream history; do not merge or reset it.
- Worker 1 reviewed journal contracts, recovery, Assistant handoffs, and dependencies. Worker 2 reviewed Core/SDK/plugin ownership. Worker 3 reviewed lifecycle/protocol/UI boundaries and Codex guidance. This was source review: implementation tests were inspected, not rerun.
- `runvil-journal` is independent at the existing Core pin. `runvil-harness-journal` retains harness dependencies and is not an allowed Assistant dependency. Journal admission/facts can eventually own durable deduplication/history; live tasks, subscriptions, Stop/steering, previews, and consent remain Assistant responsibilities.
- One journal belongs to one chat stream, meaning one agent conversation. Use per-conversation directories containing the journal and sidecars; enumerate those directories and open the known stream for history. No separate persistent index or global stream-listing API is needed. Deletion must await outstanding work and release that chat's handles. Durable integration must await recording before dispatch or releasing consent; enqueueing an Activity event is not a durability barrier. Recovery never replays an effect or reinstates grants.
- Selected-plugin attachment now filters handles correctly. MCP cleanup is verified: fresh `pack_with` selection replaces Assistant's revision map, active wrapper cache, refresh flag, global lookup gate, and redundant ownership/route wrapper. Plugin-owned transport/catalog/credential epochs remain authoritative. A generic execution race was also fixed: review-observer closure cannot override the actual tool result.
- Core exposes endpoint identity. Strengthen the private-history guard beyond ModelId using endpoint URL/dialect. Public cross-model projection remains an upstream gap.
- Project rename/removal still checks process-wide busy state. Scope the guard to the affected project, retaining serialization with admission. Running project A must not block idle project B.

## Proposed next work

1. Bounded cleanup: strengthen replay target identity, simplify MCP selection/cache ownership, and scope project busy checks. Preserve exact selection, generic consent, per-chat PluginRun lifetime, and no automatic remote retries. Verify changed URL under the same model ID, A-to-B-to-A MCP settings, changes during review, independent chats, explicit reselection, and project admission/removal races.
2. Visible UI outcome: current-process Activity overview showing running chats, pending approvals, unread completions and failures, with navigation to the exact chat. Add only the typed status needed by this view; stop deriving general status from approval DOM nodes. No persistent history index or new manager.
3. Visible UI outcome: small Settings panel with send-key preference and Light/Dark/System appearance, reusing preference persistence. No accounts framework or saved approval choices.
4. Durable history is now a viable bounded follow-up using one independent journal per conversation. Verify restart discovery, interrupted/unknown outcomes without tool replay, model-history restoration, and deletion/retry with all handles released. Terminal is a later capability candidate using plugin-owned sessions and consent, with its helper packaged/tested. Do not reintroduce RAG/Bashkit without a concrete outcome. Defer duplicated event-ID cleanup until the protocol must change for a feature.

Implementation assignments: worktree 1 owns journal integration in Threads/server/protocol, root manifests, generated protocol TypeScript, and desktop startup. Worktree 2 delivered MCP/plugins cleanup and now owns Threads tests.rs plus the new persistence regression module. Worktree 3 delivered chat checkpoint/barrier/replay identity, UI source/tests other than generated protocol types, and README updates. Workers agree exact contracts directly; only main integrates, commits, and pushes. Pushes of verified commits are explicitly authorized.

MCP verification passed workspace Clippy/tests/build, formatting, UI checks/unit tests, native smoke/MCP/consent scenarios, both configured real-model approval/denial turns, and dependency boundary inspection. Native expectations now allow plugin-owned legacy catalog revalidation while still proving transport reuse and no unapproved redispatch. Production code is smaller; journal/UI implementation remains uncommitted pending combined verification.

Next action: finish the three implementations, combine them in a worker checkout, and verify journal barriers/restart/deletion plus MCP lifecycle before landing. Activity and Settings remain the next UI pair after this requested architectural cleanup.

## Last verified product state

Completed: generic Plugin API 0.16 cleanup, discoverable Files, PNG/JPEG previews, and independent chats. Feature balance is two visible UI outcomes and one harness outcome after the prerequisite cleanup.

- One active turn per chat, up to 64 active chats. Stop, steering, approvals, drafts, and queues address the exact chat/turn. Each chat retains its latest replay until the next accepted turn or deletion. Reconnect restores without resubmission; shutdown joins all tasks.
- Generic Allow once/Deny and visible Disable approvals until restart work across chats. Disable remains process-wide and memory-only. Lost reviewers deny pending questions; unfamiliar-plugin tests cover multiple requests and fallback after denial.
- Files uses the requested icon-only header control, tooltip, accessible name, shortcut, no-project flow, and right-side navigation. Text/Markdown/diff and bounded PNG/JPEG previews work without inference or approval.
- Prior integrated features passed Rust formatting/lint/tests, generated protocol drift checks, UI checks/unit tests, relevant hidden native scenarios, and two actual model consent turns using `unsloth/unsloth/gemma-4-26B-A4B-it-GGUF`. Use `ASSISTANT_TEST_HIDDEN=1`.
- Public CI uses hosted Windows and pinned actions. The optional standard-account GHA desktop runner is restricted server-side to the trusted master manual smoke and passed its native smoke. Repository defaults are read-only, Actions PR approvals disabled, external-contributor review required, and SHA pins enforced. The other-repository runner audit was read-only and is complete.

## Boundaries and verification

Plugins remain self-contained; Host integration and consent stay generic. No permission persistence. No Assistant scaffolding for upstream shortcomings: maintain [runvil-gaps.md](runvil-gaps.md) and move to unblocked features. Public budget/compaction helpers, structured STD failures, progressive discovery, and public MCP tool-name lookup remain gaps. Use Codex as a guide; never vendor or depend on it. Ignore `design/reserve/`.

Documentation-only commits need content/link and diff checks. Implementation follows proportional checks in `AGENTS.md`; inference/tools/consent changes also require both configured real-model turns. Keep incomplete implementation uncommitted, push tested units promptly, and track CI without waiting to start independent work. Never create topical branches or merge commits.
