# transport

Own authenticated WebSocket framing, exhaustive Zod wire decoding (`socket-events.ts`), handshake catch-up and bounded reconnect backoff for one selected host. Leave turn state, drafts and DOM views to callers (`socket-events.ts` reuses bounded schemas from `composer/` and `turns/`). Validate every frame before dispatch, never buffer or resend commands across disconnects, and keep connections retargetable across hosts.
