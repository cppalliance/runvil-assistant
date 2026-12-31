# Assistant crates

Keep application code in focused, acyclic components. Test conversation work without a server and the server without a window. Add a shared abstraction only when real callers need it.

- Rust owns work, authorization and outcomes. Clients submit intent and render confirmed events. A disconnect detaches a subscriber. Only an explicit Stop requests cancellation from the client. Treat the host service as headless: never add new host GUI dialogs (`with_project_picker` in `assistant-server` is legacy local-only scaffolding) or assume client and host share a filesystem, clipboard or display.
- Separate durable public facts, private model history and temporary resources. Recovery must never recreate grants, repeat effects or infer success from a closed connection.
- Bound queues and waits. Keep blocking work off async executors and release synchronous locks before awaiting. Cancel owned work and await cleanup. Retry only safe operations with bounded backoff.
- Keep credentials and private data out of public events, errors and logs. Validate untrusted inputs at each boundary. Replace saved files atomically using synced private same-directory temporary files.

## Where code belongs in `crates/`

Keep the crate dependency graph strictly acyclic across three roles:
- **Foundations (`assistant-protocol`, `assistant-project`, `assistant-input`):** Wire types (`assistant-protocol`), bounded read-only `/project` access (`assistant-project`), and prompt, attachment and chat-instruction validation (`assistant-input`).
- **Execution and storage (`assistant-inference`, `assistant-mcp`, `assistant-plugins`, `assistant-journal`, `assistant-chat`):** Model discovery and sessions (`assistant-inference`), MCP configuration adaptation (`assistant-mcp`), generic pack/tool dispatch and **@** mention search (`assistant-plugins`), durable Runvil journal encoding (`assistant-journal`, built on `assistant-protocol`), and single-turn model/tool loops (`assistant-chat`).
- **Coordination and shell (`assistant-threads`, `assistant-server`, `runvil-assistant`):** Multi-chat task lifetimes, journal reconciliation, archive/follow-up state and terminal heads (`assistant-threads`); loopback HTTP/WebSocket serving, embedded `ui/` builds and profile draft/read-state writers (`assistant-server`); and the client-side Tauri window and export shell (`runvil-assistant`).
- **When NOT to create or place code in a domain crate:** Keep Tauri windowing strictly in `crates/runvil-assistant`, keep adapter test binaries (such as `crates/assistant-mcp/examples/mcp-fixture.rs`) inside their owning crate's `examples/`, and place shared domain logic in the lowest owning crate rather than creating utility crates.
