# Assistant crates

Keep application code in focused, acyclic components. Test conversation work without a server and the server without a window. Add a shared abstraction only when real callers need it.

- Rust owns work, authorization and outcomes. Clients submit intent and render confirmed events. A disconnect detaches a subscriber. Only an explicit Stop requests cancellation from the client.
- Separate durable public facts, private model history and temporary resources. Recovery must never recreate grants, repeat effects or infer success from a closed connection.
- Bound queues and waits. Keep blocking work off async executors and release synchronous locks before awaiting. Cancel owned work and await cleanup. Retry only safe operations with bounded backoff.
- Keep credentials and private data out of public events, errors and logs. Validate untrusted inputs at each boundary. Replace saved files atomically using synced private same-directory temporary files.
