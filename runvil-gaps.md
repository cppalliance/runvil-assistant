# Runvil gaps for the owner

Record upstream shortcomings here and continue with another unblocked feature, following AGENTS.md. Each new entry should identify the user-visible action, affected crate or API, concrete evidence, and capability the owner needs to provide. This file is a handoff for upstream work. Entries do not establish Assistant feature priorities.

## Existing observations

These observations were carried over from todo.md. Recheck relevant evidence when revisiting a blocked feature.

- `runvil-host` / `runvil-lua`: provide Lua-independent `UsageAnchor`, `estimate_tokens`, and `precheck` (so `runvil-lua` can be dropped), plus a public history compactor.
- `runvil-host`: `selected_view` filters packs but still lists and reattaches all plugin handles; a failed run-begin stays cached on `PluginRun`; no per-server credential rotation on an existing `PluginSet`.
- Cross-model replay: need a public projection retaining public tool exchanges plus provider/endpoint identity that detects a URL change behind an unchanged model ID.
- `plugin-std`: `Read` reports an extra unshown line on a trailing LF; `Glob` and `ListDir` return formatted text instead of typed matches for links; `Read` loses structured failures (out-of-range offset, binary, PDF) on model calls so callers must never classify by output text; `Glob` is literal, case-sensitive, and byte-capped rather than cancellable fuzzy search.
- Progressive tool discovery: discovery, invocation, and argument validation over rendered tools are private outside Host, and large tool catalogs can block inference; need standalone public APIs with no silent truncation.
- `runvil-vfs` and `plugin-mcp-client`: need bounded directory enumeration, atomic no-follow file reads, and a public typed lookup for original MCP namespace and tool names.
- `runvil-journal`: adoption is blocked by its normal `runvil-harness` dependency in both the pinned and reviewed Core revisions; upstream independence is required.
- `plugin-web`: domain filters apply to returned search results after the outbound request; they do not establish an outbound domain policy.
- `plugin-rag` / `plugin-bashkit` (only if retained anywhere): `rag/clear` retains cumulative byte and mutation limits, and Bashkit model calls need typed failure envelopes.
- Plugin permissions support only Allow Once and Deny. We will improve this later but for now just work with it. Dont try to persist the permissions across launches.
