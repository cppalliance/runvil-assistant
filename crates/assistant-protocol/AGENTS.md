# assistant-protocol

Define one shared wire contract independent of runtime services, storage and transport. Regenerate `ui/src/protocol.ts` via `cargo test --locked -p assistant-protocol` with `UPDATE_ASSISTANT_TYPES` set to 1, and update the UI wire decoder in lockstep. Identify work by conversation and turn, with stable item and decision identities; previews and progress never advance replay cursors. Pass file snapshots or virtual paths, never host paths, and keep new client-device preferences out of host state.
