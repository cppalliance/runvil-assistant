# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [rust-rulebook.md](../tools-public/rulebooks/rust-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the API rulebook, `CONTINUITY.md`, and this handoff. Main orchestrates three workers in detached worktrees; workers author implementation/tests, main reviews, integrates, verifies, commits, pushes and tracks CI. Pushes of verified commits to canonical upstream `master` are explicitly authorized. Never create topical branches or merge commits. Other repositories are read-only.

**Test the desktop locally; do not depend on the Windows CI runner.** Run hidden fixture windows and serialize native tests. The restricted manual CI smoke is supplemental.

## Active story

The authorized Activity and Settings UI pair is verified for delivery. Terminal plugin support was the selected harness feature; its feasibility review found [upstream integration constraints](runvil-gaps.md#terminal-integration-blockers). The gaps are recorded; no Host session manager or sandbox checks were added.

**Integrate Runvil services. Never build extensive Assistant implementation to replace Runvil shortcomings.** Preserve one independent journal per conversation. Never use `runvil-engine` or `runvil-harness`, even transitively. `runvil-engine-types` is separately allowed; `runvil-harness-journal` is not.

## Current ownership and acceptance

- Worktree 1: Activity, shared UI wiring, typed review/outcome state and its tests. Sidebar bell/Ctrl+Alt+U lists one row per chat; pending approvals sort first. Navigate to the exact chat; mark-all clears current unread marks without deciding requests or hiding running work. Later results can become unread. Preserve focus, drafts and Files across opening, closing and reconnect.
- Worktree 3: Settings, appearance/composer/menus, protocol/preferences schema and its tests. File menu/Ctrl+, opens the same dialog. Enter/Ctrl+Enter preference and Light/Dark/System use existing atomic draft storage. Preserve legacy data, drafts and selection. Save failure keeps local choices applied and offers retry; successful choices survive restart.
- Worktree 2: Terminal public-API feasibility and independent review of both UI features. No implementation added. Plugin registration and generic callbacks are supported. Run-scoped cleanup exists; retaining sessions across turns while cancelling yielded work lacks a public boundary. The documented trusted-helper exclusion from writable projects is not enforced upstream. Keep the divergent terminal clone untouched.
- Main: review, documentation/tracker integration, combined checks, commits/pushes, CI and worktree synchronization. Shared author ownership stays exclusive even when exact snapshots are copied into a combined verification checkout.

## Verified state and next action

Both UI handoffs passed combined verification in worktree 3: formatting, all-target/all-feature Clippy, workspace tests, binaries/examples build, generated protocol and all UI checks/units. Local desktop scenarios passed Activity reconnect/approval/cutoff/focus/Files, Settings restart/theme/send-key and save failure/retry, concurrent chats/recovery, queued text, smoke and generic consent. A hidden-fixture keyboard failure was fixed by clicking the editor before the shortcut; no product change or weakened assertion. Both configured actual-model Allow once/Deny turns passed. Visual review caught shared CSS status-dot collisions in Activity; scoped attributes fixed them, with a passing native regression and corrected dark/light captures. All three workers completed their frozen handoffs. Land the verified snapshots, synchronize all worktrees and track CI without waiting. Reuse successful checks unless changes justify repeating them.

The preceding cleanup is committed and passed local checks and CI: MCP uses fresh Runvil packs instead of Assistant revision/cache wrappers; independent `runvil-journal` owns each chat's durable records; private model history is bound to model/endpoint/dialect; admission and project busy checks remain scoped to the affected chat/project. Recovery never repeats tool effects, queued sends or permission decisions. Failed durable storage initialization stops startup. Historical approvals are audit/display facts only.

## Boundaries and backlog

- Two substantial visible UI outcomes per harness outcome. Activity and Settings are the current pair. Finish the tested story before expanding it. Terminal remains deferred until supported composition satisfies the documented constraints; do not substitute another terminal implementation.
- Plugins own behavior, permission policy, enforcement and resources. Host mechanisms stay generic. Allow once, Deny, cancellation and process-local Disable approvals until restart remain intact. Never persist grants or approval mode.
- Use Codex as a guide, not a mandatory architecture. Current Settings reference evidence comes from the installed bundle; no targetable Codex window was available for live observation. No Codex dependencies or copied implementation.
- Upstream gaps include Lua-independent budgeting, public compaction/cross-model projection, structured STD failures, progressive tool discovery, public original MCP names and journal retention preserving receipts/recovery. Keep evidence in `runvil-gaps.md`; no substitute service, SQL/pruning or speculative framework in Assistant.
- After this pair, choose the next small supported visible interaction from `design/`, excluding `design/reserve/`. Reassess service availability before another harness feature. Do not reintroduce RAG/Bashkit without a concrete user outcome.
