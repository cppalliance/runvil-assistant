# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), applicable language rulebooks, [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the API rulebook, CONTINUITY.md and this handoff. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and synchronizes. Verified pushes to canonical upstream master are authorized. Never create topical branches or merge commits. Other repositories are read-only.

**Keep going after verified checkpoints.** Land tested units promptly and track CI in the background. Test locally with hidden WebViews; serialize native runs. Never wait for the Windows runner to establish UI behavior. Main authors no implementation or tests.

## Active story and immediate handoff

The palette and plugin chooser pair is committed, pushed and CI passed; all worktrees are synchronized with search WIP preserved. Continue the next visible pair: find a chat by something said in it, and copy one completed turn as Markdown. Reuse existing public transcript records and clipboard behavior; no search index, storage service or exporter framework.

Search chats through Ctrl+K, type a phrase from a submitted prompt or completed reply, see its excerpt and open the matching turn. Keep title/draft matching, blank-query recent chats, Ctrl+F and command-palette behavior. Search only loaded/restored public conversations. Exclude private and provisional output and tool-progress summaries. Return one result per chat and a bounded excerpt containing the match.

Copy turn as Markdown belongs beside the existing answer-only Copy action. It copies that completed/incomplete turn's prompt/steering, public activity summary and final answer, without neighboring turns, attachment bytes, controls or private state. Reuse the existing copy feedback, including failure. This is an Assistant extension guided by Codex's copy actions, not a claim of exact parity. Stopped/failed-turn controls are outside this slice.

## Exclusive workers

- Worktree 1: expanded chat search. Owns conversation-copy.ts, the narrow public search accessor and turnMarkdown(row), search.ts or new chat-search.ts, shortcuts.ts, dedicated search/source tests. Also owns chat-search.css and index.html's search label/placeholder only. Search is frozen and copied into worktree 3. Title/excerpt styling is fixed. The restart test now uses a real click before Ctrl+K after instrumentation confirmed no key events from programmatic focus; application shortcut behavior was unchanged. Preserve generic palette filtering.
- Worktree 2: plugin backend handoff and actual-model checks complete. Copy turn UI is frozen in clipboard.ts, pending-turn.ts, copy-turn.css, app.css (copy/search imports), and dedicated copy-turn unit/native tests. Worker 1 alone edits conversation-copy.ts. No further backend edits unless verification identifies a defect.
- Worktree 3: Owns only new ui/test/transcript-actions.test.mjs plus independent combined native verification. Final sources are combined and built in worktree 3; all native checks and captures passed, and the native slot is released. Use existing fixtures and public events, no new harness framework.
- Main: shared docs/tracker, review, combined checks, commit/push/CI, safe synchronization. Only copy frozen reviewed handoffs. Preserve in-flight search changes while advancing detached heads. Never create merge commits or branches.

## Verified handoff

Plugin metadata comes from existing local/MCP installations. Null/absent enables all installed names; [] suppresses all model offers/invocations and MCP discovery. Unknown names reject without broadening or replacing usable packs. Unchanged local selection reuses resources; a successful new selection replaces local packs only for the next turn, with previous Tools retaining their own ownership. MCP resources stay conversation-owned; excluding it does not promise termination of an existing connection. Files browsing remains independent.

Sent/queued inputs capture choices. Differing selections cannot steer the active turn; explicit name sets compare independently of order/duplicates while exact queued markers survive recovery. Retry restoration preserves newer composer choices. Unavailable saved names remain visible/removable. Existing storage boundaries apply: unsent drafts save choices, submitted turns restore captured choices, and later unsent changes on used chats stay window-local until Send. No grants or approval mode are persisted.

Combined Rust format, all-target/all-feature Clippy, workspace tests, protocol drift, desktop build, UI checks/units and relevant native scenarios all pass. Native coverage includes chooser/queue/edit/reload/restart, reconnect/steering, consent and palette, with inspected dark/light desktop and narrow captures. The sole native failure was a test waiting for a checkbox removed by successful selection; it now explicitly verifies removal. Both actual-model Allow once/Deny desktop turns passed with exact decision identities, permitted file content only after approval and completed replies. Hidden windows closed; no commands/native slot remain active. Reuse successful checks until changes justify repeating them.

## Acceptance and next action

Combined Rust format/Clippy/workspace tests/build, UI checks and all unit tests pass for the new pair. All new native suites plus smoke, palette, Markdown and steering regressions pass. Inspected desktop/narrow dark/light captures fit correctly. Independent checks preserve pending approvals and drafts, issue no consequential commands, exclude provisional/private content, and restore identical copied Markdown after restart. Land, push and synchronize, then continue the Files controls pair. Test search against identical chat titles and a phrase found only in one reply, exact-row navigation after cold restart, draft/Files preservation and no network action from search. Test middle-turn copying, public summary boundaries and clipboard failure. Run UI type/lint/unit checks and relevant local native interactions, plus required integrated Rust/build checks. No dependency or inference change is planned for this pair. Read-only prep found full-width Files and Quick open project files can reuse existing UI owners; review caller contracts before starting. Terminal canonical APIs are unchanged and the existing gaps remain; no workaround or dependency update.

## Boundaries and backlog

- Broad visible outcomes first; two UI outcomes per harness outcome. Palette plus chooser deliver that pair over generic plugin selection. Continue UI delivery; do not invent a harness feature just to fill a slot.
- Integrate Runvil services. Record blocked interactions, APIs and evidence in [runvil-gaps.md](runvil-gaps.md); never build substantial Assistant substitutes.
- Never use runvil-engine or runvil-harness, even transitively. runvil-engine-types is allowed; runvil-harness-journal is not. One independent runvil-journal per chat.
- Plugins own behavior, policy, enforcement and resources. Generic Allow once, Deny, cancellation and process-memory Disable approvals until restart remain. Never persist permissions.
- Terminal remains deferred on documented cross-turn cancellation and trusted-helper gaps. Do not add Host sessions/sandbox machinery or alter the divergent terminal clone.
- Use Codex as a guide, independently implemented. Ignore design/reserve. Earlier Activity, Settings and two-pane Files are landed and verified; preserve their behavior.
