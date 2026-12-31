# Assistant Crates

Workspace crates implement host capabilities, wire contracts, repo verification, and the desktop shell as flat, acyclic packages. Each domain role or binary lives in its own crate subdirectory. Only this guide stays at the directory root; workspace configuration lives at the repository root. Shared Rust helpers go in the lowest owning crate rather than utility crates to keep tiers decoupled.

- Keep dependency flow strictly downward across tiers: pure wire and project foundations at the bottom, storage and external adapters above them, conversation orchestration next, HTTP and socket serving above orchestration, and the native desktop window shell at the top.
- Keep verification automation isolated in its own standalone crate free of product dependencies, and document each crate's tier, allowed workspace dependencies, and guarantees in its crate root.
- Rust owns work, authorization, and durable outcomes while clients submit intent and render confirmed events; a closed socket only detaches that subscriber, and only an explicit stop command requests cancellation.
- Keep the host service headless so every server operation succeeds without a display, native modal dialog, shared filesystem, or shared clipboard.
- Separate durable public transcript events, private model context, and temporary turn resources; recovery reports interrupted work as uncertain without recreating grants or repeating external effects.
- Bound queues and waits, run blocking work off async executors, release synchronous locks before awaiting, and replace saved files atomically through synced same-directory temporary files.
- Validate untrusted input at every boundary and keep credentials and private host paths out of public events, errors, and logs.
