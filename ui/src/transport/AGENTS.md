# transport

Own authenticated WebSocket framing, exhaustive Zod wire decoding, handshake catch-up, bounded reconnect backoff and connection status indicators for one selected host. Leave turn lifecycles, drafts and feature views to callers. Validate every incoming frame before dispatch, reject outgoing commands immediately while offline so callers control retry, and keep connections retargetable across hosts.
