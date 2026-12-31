# Assistant crates

Keep application code in focused, acyclic components. Test conversation work without a server and the server without a window. Add a shared abstraction only when real callers need it.

- Rust owns work, authorization and outcomes. Clients submit intent and render confirmed events. A disconnect detaches a subscriber. Only an explicit Stop requests cancellation from the client. Treat the host service as headless: never add new host GUI dialogs (`with_project_picker` in `assistant-server` is legacy local-only scaffolding) or assume client and host share a filesystem, clipboard or display.
- Separate durable public facts, private model history and temporary resources. Recovery must never recreate grants, repeat effects or infer success from a closed connection.
- Bound queues and waits. Keep blocking work off async executors and release synchronous locks before awaiting. Cancel owned work and await cleanup. Retry only safe operations with bounded backoff.
- Keep credentials and private data out of public events, errors and logs. Validate untrusted inputs at each boundary. Replace saved files atomically using synced private same-directory temporary files.

## Where code belongs in `crates/`

Keep the crate dependency graph strictly acyclic from bottom to top:
- **Foundations (`assistant-protocol`, `assistant-project`, `assistant-input`):** Wire types (`protocol`), bounded read-only `/project` access (`project`), and prompt/attachment/chat-instruction validation (`input`).
- **Execution & storage (`assistant-inference`, `assistant-mcp`, `assistant-plugins`, `assistant-journal`, `assistant-chat`):** Model discovery/sessions (`inference`), MCP config adaptation (`mcp`), generic pack/tool dispatch and `@` mention search (`plugins`), durable Runvil journal encoding (`journal`), and single-turn model/tool loops (`chat`).
- **Coordination & shell (`assistant-threads`, `assistant-server`, `runvil-assistant`):** Multi-chat task lifetimes, journal reconciliation, archive/follow-up state and terminal heads (`threads`); loopback HTTP/WebSocket serving, embedded `ui/` build (`build.rs`) and profile draft/read-state writers (`server`); and the client-side Tauri window and export shell (`runvil-assistant`).
- **When NOT to create or place code in a domain crate:** Never put workspace-wide binaries or UI shells inside library crates (keep Tauri in `runvil-assistant` and test fixtures like `examples/mcp-fixture.rs` in the owning adapter crate), and never add shared grab-bag crates.
