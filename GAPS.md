# Requests for the Runvil owner

Recheck against the pinned public interfaces before relying on an entry. Mark extraction only when an existing internal facility is confirmed. Otherwise describe the needed extension. Remove adopted or obsolete entries. These requests do not set feature priority.

## Requested extensions

- Choose a model for an image draft. The pinned public `ModelDescriptor.images` defaults to false; discovery collapses absent capability metadata into that value. Preserve supported, unsupported and unknown image input support through the public descriptor and discovery. Explicit unsupported must let Assistant explain why Send is unavailable while retaining the draft and images; switching to supported must enable the same draft, and unknown or manual selectors must remain usable. Evidence: `runvil-types/src/model/catalog.rs` descriptor construction and `host-client/src/transport.rs` discovery projection.
- Branch from a completed answer. Public `ForkJournal`, `Origin::Fork` and `ArchiveWriter::publish_prefix` support archive runs; Assistant records keyed submissions with `StreamJournal`, whose runs cannot be opened as archives. Extend the public stream journal to fork/import a selected sealed prefix and its opaque checkpoint, with a caller-owned retry identity, atomic destination visibility, cancellation and uncertain-commit reconciliation. Retrying after a lost acknowledgment must return the same independent destination without resetting later work; the source stays unchanged and no tool effects or grants replay. Avoid requiring Assistant to duplicate the journal's existing publication and fork machinery.
- Resume a compacted chat. Public compaction works, but saved messages lose summary identity and reused call IDs require exchange reconstruction. Round-trip a compacted conversation with repeated provider IDs and preserve summary boundaries and reply pairing.
- Stop a yielded terminal command. Sessions belong to retained Packs. Provide cancellation with completion acknowledgment so work stops before the project becomes idle, without discarding unrelated sessions.
- Grant a writable project safely. Helper lookup checks an absolute existing file. Reject or isolate writable roots covering trusted launch files before execution.
- Report file tool outcomes. Model callers receive some failures as trusted text. Distinguish a missing file from a successful read containing the identical diagnostic while preserving recovery text.
- Browse large or changing folders. Listing collects all entries before returning; metadata checks and reads are separate. Bound enumeration at the source and offer atomic reads that reject aliases even when paths change.
- Review project changes. File previews show supplied patches only. Provide cancellable, typed status and selected diffs distinguishing staged, unstaged and binary changes.
- Choose a local skill. Installed tool catalogs describe Packs. Provide authorized skill discovery and reads with stable identity, resource scope and per-item errors.
- Enforce restricted web search. Domain filters currently discard returned hits. Support enforceable pre-dispatch restrictions or report unsupported before sending a query.
- Identify a discovered MCP tool. Original routing information is private. Provide a typed way to display the original server and tool for an offered identity without decoding aliases.
- Select several MCP servers for one turn. Public plural resources can return the usable catalog when only some selected servers connect, but Rust callers cannot inspect which selections failed; the public readiness methods are Lua-only and Pack replay metadata does not promise that information. Expose typed per-selected-server readiness and safe failure details through the public Rust catalog so Assistant can explain partial availability and offer retry without decoding aliases, inspecting private metadata or building its own routing layer.
- Switch models with private replay data. Current continuation stays bound to its original route. Provide a public projection preserving complete tool exchanges while excluding incompatible private data.
- Navigate file search results. Formatted, byte-limited output cannot reliably identify every match. Provide cancellable typed results with explicit truncation.

## Watch

Long chats save cumulative private checkpoints with receipts. If growth proves material, request bounded retention that preserves recovery and receipt reconciliation.
