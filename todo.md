# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), [rust-rulebook.md](../tools-public/rulebooks/rust-rulebook.md), [AGENTS.md](AGENTS.md), and this file. The hourly refresh reads the API rulebook, CONTINUITY.md and this handoff. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and synchronizes. Verified pushes to canonical upstream master are authorized. Never create topical branches or merge commits. Other repositories are read-only.

**Keep going after verified checkpoints.** Land completed units promptly, track CI in the background and proceed to the next supported visible outcome. Test the desktop locally with hidden fixtures and serialized native runs; Windows CI is supplemental.

## Active story

Make existing actions discoverable through a command palette and let the user choose installed plugins for subsequent messages. These are the next two UI outcomes; the matching harness outcome is generic Runvil-backed plugin selection. Preserve independent chats, captured inputs, generic consent and existing Files behavior. Do not build new registries, storage services or permission machinery.

The command palette is implemented and locally verified: View or Ctrl+Shift+P searches existing callbacks; Ctrl+K remains Search chats. It includes new chat, chat search, Find, Files, Activity, Settings, model choice and opening a project when available. Cancelling restores draft selection/focus; executing closes before handing focus to the chosen action. IME, held Enter and availability races are covered. Dark/light captures were inspected. Type/lint checks, all UI units, desktop build and both native scenarios passed. Land this independent UI unit promptly, then continue the plugin chooser.

The plugin chooser displays actual installed plugin names and versions from Runvil metadata. Null/absent selection means all installed plugins; an explicit empty list means no model tools, including MCP. MCP still requires its existing explicit server configuration. Unknown names fail without silently broadening selection. Selection is captured when a message is sent or queued; later edits affect later messages only. Local Files browsing remains independent. Plugin preferences are not permission grants.

## Exclusive worker ownership

- Worktree 1: palette handoff frozen; after landing/sync, implement worker 3's plugin shared wiring. Owns app.ts, index.html, app.css, shortcuts.ts and menus.ts, palette modules/tests, and chat-list.ts's plugins initialization only. No other worker edits these paths.
- Worktree 2: assistant-plugins selection and narrow assistant-mcp metadata/gating, needed assistant-chat/threads/server integration, Rust protocol and generated protocol.ts, Rust tests. Existing MCP installation supplies its own metadata; local PluginSet supplies local metadata. Compose these without a parallel registry. Validate before attachment; reuse unchanged selection, replace local resources only at new-turn setup, retain immutable in-flight ownership. MCP remains chat-owned. No UI implementation beyond generated types.
- Worktree 3: generic plugin-picker modules and focused UI/native tests; chat.ts, draft-storage.ts, socket-events.ts, composer-files.ts, turn-controller.ts, pending-turn.ts, chat-history.ts, turn-recovery.ts, composer.ts, follow-ups.ts and follow-up-sync.ts. transcript.ts only if typing requires. Uses existing preference/history owners; captures plugin choice with queued input without broader queue refactoring. Coordinates wire contract with worker 2 and shared markup/styles with worker 1.
- Main: review contracts and diffs, shared docs/tracker, combined checks and local native/live verification, commits/pushes/CI, synchronize all worktrees. No implementation or test authoring in main. Workers must declare extra paths and freeze handoffs before integration.

## Acceptance and next action

Implement the agreed narrow metadata contract: Ready.plugins contains name/version; Draft.plugins and TurnInput.plugins are nullable name arrays with legacy defaults. Use PluginSet.attach_selected for local installation selection and gate MCP discovery using its actual metadata identity. Do not hardcode identities in the UI. Prove unknown selection rejection, empty selection with configured MCP, unchanged selection resource reuse, independent chats, active/queued turn immutability and Files independence.

Run focused crate tests and UI checks/units, generated protocol drift and real-listener coverage. At integration run formatting, all-target/all-feature Clippy, workspace tests, desktop build and focused native interactions. Serialize hidden WebView tests. Verify keyboard/focus, error and recovery paths, retained draft/preferences across chats/restart, and that changing selection or opening the palette never sends Ask/Decide. Because tools change, run both configured actual-model desktop turns, including Allow once and Deny, before committing. Reuse successful checks until new changes justify repeating them.

## Last verified state

Activity, Settings and the corrected Files layout are committed, pushed and CI passed. Main and all three detached worktrees were clean and synchronized before this story. Activity derives typed chat state without a scheduler. Settings uses existing atomic preference storage, supports theme/send-key and failed-save retry. Files shows preview left and tree right with accessible outer/inner resize dividers and window-local width retention. Local dark/light, narrow and resized captures were inspected. Required Rust/UI checks, focused native regressions and both configured actual-model turns passed. No earlier verification commands remain running.

The preceding cleanup uses independent per-chat journals and generic plugin consent/progress/results. MCP uses Runvil packs, private model history remains bound to model/endpoint/dialect, and admission/project busy checks stay scoped. Recovery never replays tool effects, queued sends or approvals. Historical permission decisions are inert audit facts.

## Boundaries and ranked backlog

- Integrate Runvil services; never compensate for missing APIs with substantial Assistant architecture. Record blocked interaction, public API and evidence in [runvil-gaps.md](runvil-gaps.md), then move to an unblocked feature.
- Never use runvil-engine or runvil-harness, even transitively. runvil-engine-types is allowed; runvil-harness-journal is not. One independent runvil-journal per chat.
- Plugins own behavior, policy, enforcement and resources. Host consent remains generic: Allow once, Deny, cancellation and process-memory Disable approvals until restart. Never persist grants or approval mode.
- Terminal remains deferred on the documented cross-turn cancellation and trusted-helper gaps. No Host session/sandbox substitute; leave the divergent terminal clone untouched.
- Use Codex as a guide, independently implemented. Ignore design/reserve. Bundle evidence is available; no targetable live Codex window was found previously.
- Finish palette and plugin chooser first. If public selection APIs require substantial scaffolding, stop the blocked portion and deliver expanded chat search as the next independent visible outcome. Re-rank from design sources and current app after this pair; avoid speculative feature inventories.
