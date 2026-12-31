# assistant-protocol

Define one shared wire contract independent of runtime services, storage and transport. Generate `ui/src/protocol.ts` with `UPDATE_ASSISTANT_TYPES=1 cargo test -p assistant-protocol` and update `ui/src/transport/socket-events.ts` in lockstep. Identify work by conversation and turn, with stable item and decision identities; previews and progress never advance replay cursors. Pass file snapshots or virtual paths, never host paths, and keep new client-device preferences out of host state.
