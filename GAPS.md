# Runvil gaps for the owner

Record upstream shortcomings here and continue with another unblocked feature, following AGENTS.md. Each new entry should identify the user-visible action, affected crate or API, concrete evidence, and capability the owner needs to provide. This file is a handoff for upstream work. Entries do not establish Assistant feature priorities.

## Existing observations

These observations were carried over from todo.md. Recheck relevant evidence when revisiting a blocked feature.

### Structured STD outcomes

Reverified against STD `3612eaf931bcfc234a8baed87e50db4c733b8019` during the Plugin API 0.16 cleanup. A user can approve a missing or oversized file read and receive a diagnostic as successful `ToolOutput`; some invalid-regex searches behave similarly. Permission refusal is a structured error. The generic Host therefore preserves the plugin's declared outcome and literal output instead of parsing text or probing files to classify it. See the plugin's [Read implementation](../runvil-plugin-std/crates/plugin-std/src/read.rs) and [Grep implementation](../runvil-plugin-std/crates/plugin-std/src/grep.rs). Upstream needs structured failure outcomes that retain the model-facing recovery guidance, so generic callers can distinguish completion from failure without knowing the tool.

### Other observations

- `runvil-journal`: long conversations retain repeated cumulative private checkpoints. At the pinned Core revision, `Writer::commit` inserts each batch's private state into the receipt-bearing `batches` table ([write.rs](../runvil-core/crates/runvil-journal/src/write.rs)); no public retention/compaction operation is exposed. Assistant records the prior checkpoint at admission and the completed checkpoint before adopting new history. If disk growth becomes material, provide upstream retention that preserves receipt/recovery guarantees. Do not add Assistant SQL, pruning, or a second storage index.
- `runvil-context`: `Record` is not deserializable and `Record::is_summary` cannot be restored from saved `SharedItem` checkpoints. Reconstructing a `runvil_context::Conversation` from persisted `SharedItem` history also has to replay assistant tool batches through `append_exchange` rather than `Record::exact` so provider-reused tool call IDs across turns keep local correlation aliases on `project()`. Upstream needs a lossless restore path (or public summary/alias constructor) before Assistant persists compacted summary records across restarts.
- `runvil-host`: a failed run-begin stays cached on `PluginRun`; recreating the execution scope remains the retry boundary. Selected attachment and MCP credential rotation are resolved observations below.
- Cross-model replay: need a public projection retaining public tool exchanges when private provider data cannot be reused. Endpoint identity is already available through `Model::endpoint()`, `Endpoint::base_url()`, and `Endpoint::dialect()`; strengthening Assistant's existing replay guard is local work, not an upstream blocker.
- `plugin-std`: `Read` reports an extra unshown line on a trailing LF; `Glob` and `ListDir` return formatted text instead of typed matches for links; `Read` loses structured failures (out-of-range offset, binary, PDF) on model calls so callers must never classify by output text; `Glob` is literal, case-sensitive, and byte-capped rather than cancellable fuzzy search.
- Progressive tool discovery is now available through `runvil-tools::ToolSet`, including catalog validation, search and dynamic-call resolution. Assistant uses it for rendered tools and no longer enforces its former MCP offer-size cap. Target argument validation and execution remain with the Plugin; Core's resolver validates the discovery wrapper.
- `runvil-vfs` and `plugin-mcp-client`: need bounded directory enumeration, atomic no-follow file reads, and a public typed lookup for original MCP namespace and tool names.
- `plugin-web`: domain filters apply to returned search results after the outbound request; they do not establish an outbound domain policy.
- `plugin-rag` / `plugin-bashkit` (only if retained anywhere): `rag/clear` retains cumulative byte and mutation limits, and Bashkit model calls need typed failure envelopes.
- Plugin permissions support only Allow Once and Deny. We will improve this later but for now just work with it. Dont try to persist the permissions across launches.

## Terminal integration blockers

`plugin-terminal` is statically linked into `assistant-plugins` and offered via Core progressive discovery (`OfferMode::Dynamic`), without supplying per-call `runvil/terminal` workspace grants yet. Registration and generic consent are supported; the following boundaries still block wiring writable project grants and helper packaging in Assistant. No substitute Host terminal service was added.

### Background command lifetime

User action: run a command that yields a session, then press Stop or finish the turn. Active native work must stop before the project is treated as idle. The plugin [README](../runvil-core/crates-plugins/terminal/README.md) scopes sessions to its run, and [sessions.rs](../runvil-core/crates-plugins/terminal/src/sessions.rs) retains a live session after yielding. Core's [PluginRun](../runvil-core/crates-host/host-plugins/src/scope.rs) ends plugin work only after the scope and its opened Packs drop; the public Pack has no shutdown hook. Assistant retains local Packs across turns.

Needed upstream: a plugin-owned cancellation boundary with completion semantics for active native work, distinct from retained session state. A turn-owned Pack is a narrower supported product choice, but loses cross-turn sessions. Do not build a Host terminal session manager to bridge that difference.

### Trusted helper outside writable projects

User action: grant a writable project while using a portable Assistant installation. The plugin [README](../runvil-core/crates-plugins/terminal/README.md) requires `terminal-sandbox` outside writable workspaces, while its resource contract accepts an absolute root. Helper resolution in [session.rs](../runvil-core/crates-plugins/terminal/src/session.rs) verifies an absolute existing file, without enforcing the exclusion. A selected root can encompass the portable installation.

Needed upstream: plugin-owned validation or enforcement protecting the helper and required trusted launch files from writes through the granted workspace, with a clear failure before launch. Assistant can package the upstream helper; it must not recreate terminal-specific sandbox checks.

## Project changes review

User action: open Review, see the selected project's changed files, and select a diff without asking the model. The [Git plugin repository](../runvil-plugin-git/README.md) is reserved and unimplemented. Current Host public services expose plugin execution, VFS and model/configuration services, but no repository status or diff operation. Assistant's project listing and preview can render a supplied `.diff` or `.patch`; that is not repository review.

Needed upstream: a bounded read-only repository service with typed changed-file identities and selected diffs, explicit staged/unstaged/baseline semantics, cancellation, and unsupported/binary/error outcomes. Do not create Assistant Git CLI wrappers to replace it.

## Local Skills discovery

User action: open Skills, browse available local skills, and select one for a draft. Current Core `PluginSet` exposes installed plugins, packs and tool catalogs, not local skill roots, metadata or a skill-loading operation. MCP server prompts are a separate capability and do not discover local skills. Assistant has no existing local skill service.

Needed upstream: generic discovery/read operations that own skill roots, identity, metadata, load errors and referenced-resource access. Assistant can then present and select those results. Do not invent skill execution machinery or scan another product's private stores. An installed-plugin browser can use current plugin catalogs independently.

## Resolved observations

- Journal independence is available at Core `01cd9576851a4ae872fa84803e52543df872b197`, already pinned by Assistant. `runvil-journal` depends on `journal-storage` and storage/runtime libraries, without `runvil-harness` or `runvil-engine`. The separate `runvil-harness-journal` retains the harness dependency and prompt replay format; it is not the Assistant dependency. Confirmed with the resolved normal dependency tree and both manifests.
- Journal ownership follows the user's rule: one journal per chat stream, meaning one agent conversation. Assistant now uses a per-conversation directory containing its journal and sidecars, with a fixed stream inside that chat's database. Directory enumeration discovers conversations without a separate persistent index or global stream-listing API. Deletion awaits outstanding work and releases that conversation's handles before removing its directory; persistence and native tests verify failure/retry behavior. Dropping a writer alone does not drain accepted blocking work; a final same-path lookup waits behind accepted writes after cancellation. Do not inspect private SQLite tables or persist live permission grants.
- Selected plugin attachment is available at the same Core revision. [`PluginSet::attach_selected`](../runvil-core/crates-host/host-plugins/src/scope.rs) attaches only named plugins atomically; [`selected_view`](../runvil-core/crates-host/host-plugins/src/set.rs) filters handles and remaps their slots. Use this existing operation when implementing enabled-plugin controls.
- Per-server MCP configuration changes no longer require replacing the process-wide installation. The current [MCP plugin](../runvil-core/crates-plugins/mcp/docs/plugin-mcp.md) owns connections, retained catalogs, and stale route checks. Assistant now obtains fresh explicit selections through `PluginRun::pack_with` and has removed its parallel revision/cache state. Cross-chat, A-to-B-to-A settings, denial, transport recovery, local native interactions, and configured real-model consent checks passed. Exact configuration selection remains; remote effects are never retried automatically. An external settings edit only becomes visible to immutable call resources through a fresh selection; no watcher or substitute policy engine was introduced.
- Context budgeting and history management are now Engine-free in `runvil-context` (pinned at Core `a98ed6a8ea777f40a851471490018a5a6a0d6eba`). Assistant dropped `runvil-lua` (and transitive `mlua` and `runvil-engine-types`), removed its duplicate `budget.rs`, and moved `assistant-chat` onto `runvil_context::Conversation`, `Projection`, `SharedItem`, `TokenBudget` (including `tool_reply_bytes`), `UsageAnchor`, and `Projection::precheck`. Public compaction (`Projection::admission` and `Projection::compact`) is also available in `runvil-context`.
