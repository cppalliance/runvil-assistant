# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [rust-rulebook.md](../tools-public/rulebooks/rust-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the API rulebook, `CONTINUITY.md`, and this handoff. Work on `master`; other repositories are read-only. Main orchestrates three workers in detached worktrees, reviews, integrates, verifies, commits, pushes, and tracks CI. Pushes of verified commits are explicitly authorized.

**Desktop UI verification runs locally. Do not depend on the CI runner for it.** The restricted manual native smoke is supplemental.

## Active story

The requested journal/MCP cleanup and final project-scope alignment are verified. Finish landing the tested handoff and keep all three worktrees synchronized; Activity and Settings are the next visible UI pair. Keep one independent journal per conversation. Never use `runvil-engine` or `runvil-harness`, directly or transitively; `runvil-engine-types` is a separate allowed package. Do not use `runvil-harness-journal`, which retains the prohibited harness dependency.

### Delivered cleanup

- MCP selection now obtains fresh `PluginRun::pack_with` resources. Removed Assistant's revision map, active selection cache, refresh flag, global credential-lookup gate and redundant ownership/route wrapper. Plugin-owned catalogs, transports and credential epochs remain authoritative. Exact configuration checks and no automatic remote retries remain. Review-observer closure cannot override the actual tool result.
- Independent `runvil-journal` replaces the per-chat submitted-ID set and retained public event list. Each conversation owns its directory, database and sidecars; directory enumeration discovers history without another persistent index. Live previews, subscriptions, tasks, Stop, steering and pending consent remain runtime state.
- Admission reserves a durable turn identity. Invocation intent, decisions, results and model checkpoints are acknowledged only after recording. Lost acknowledgments reconcile through journal receipts. Hot history reconciliation preserves the chat's plugin resources. Cold recovery records interruption and uncertainty without replaying tools, queues or approvals.
- Saved conversations reopen without browser recovery keys. History is inert; live turns retain their exact keys and pending questions. Stale keys cannot hide older history or clear newer recovery. Deletion releases journal readers and supports retry; failed storage initialization stops before the window opens.
- Private model history is validated with Runvil and bound to model ID, endpoint URL and wire dialect. No provider replay data enters the UI. Approval mode and grants remain process-local and reset at launch.
- Project rename/removal now checks only the affected project's running chats in both Rust and the UI. Removed the obsolete global busy query. Mutation remains serialized with admission; an unrelated project's approval stays intact while an idle project is renamed or removed.

### Verification and handoff

Combined work passed workspace tests, all-target/all-feature Clippy, formatting, generated protocol drift, binaries/examples build, UI checks/unit tests, and the all-feature dependency boundary check. The complete local desktop suite plus focused reruns covered all scenarios: six failures were corrected test assumptions about completion, retained history, model setup, wording and startup failure; no production changes were needed during that triage. Both configured real-model Allow once and Deny turns passed with `ASSISTANT_TEST_HIDDEN=1`.

The requested design refresher confirmed current ownership boundaries against `design/` without reading `design/reserve/`. Updated stale architecture descriptions, MCP freshness ownership and broken source-note links. Future search/filter proposals are explicitly subordinate to plugin ownership and broad visible UI delivery; reference inventories are not requirements to implement every feature.

The project-scope follow-up also passed combined Rust/Clippy/formatting, UI checks/units, relevant local desktop suites and both real-model consent turns. Its regression holds project A's original approval while renaming/removing B, verifies A remains protected and preserves both file contents and B's draft. Existing admission/removal race coverage still passes.

All three workers have completed their handoffs. Worktree 1 supplied Threads/server production, worktree 2 supplied regressions, and worktree 3 supplied chat/UI/native/design changes. Main combined and verified in worktree 3 and owns commits and synchronization. Do not repeat unrelated successful checks unless changes or failures warrant it.

## Next work

1. Visible Activity overview: running chats, pending approvals, unread completions and failures, with navigation to the exact chat. Derive status from existing typed lifetimes; do not add a scheduler or history index.
2. Small Settings panel: send-key preference and Light/Dark/System appearance, reusing preference persistence. No accounts framework or saved approval choices.

Feature cadence remains two substantial UI outcomes per agent-loop outcome after architectural prerequisites. Files, PNG/JPEG previews and independent chats established the prior pair; Activity and Settings are the next UI pair after this cleanup. Terminal is a later plugin-owned capability requiring helper packaging and native verification. Do not reintroduce RAG/Bashkit without a concrete user outcome.

## Boundaries and remaining gaps

Direct dependency pins matched canonical upstream heads during review. Other repositories were left untouched. The optional terminal clone has divergent local/upstream history; do not merge or reset it.

Plugins own behavior, permission policy and enforcement. The Host provides generic consent and integration. Keep Allow once, Deny, cancellation and the temporary process-memory Disable approvals until restart. Historical decision facts are display/audit data and never grant authority. No permission persistence.

Record genuine upstream friction in [runvil-gaps.md](runvil-gaps.md), then move to an unblocked feature. Lua-independent budget helpers, compaction/public cross-model projection, structured STD failures, progressive discovery and public MCP name lookup remain gaps. Journal checkpoints retain cumulative history on disk; upstream retention must preserve receipts/recovery. Never add Assistant SQL/pruning or substitute frameworks.

Use Codex as a guide; build independently within available Runvil services. Never create topical branches or merge commits. Integrate only tested work, push promptly, track CI without waiting, and leave all three worktrees synchronized while preserving any new work in progress.
