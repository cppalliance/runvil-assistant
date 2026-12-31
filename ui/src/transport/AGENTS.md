# transport

Owns authenticated socket framing, exhaustive wire decoding, handshake catch-up, bounded reconnect backoff, and connection status indicators for the selected host. It refuses to own turn lifecycles, workspace drafts, or feature views. Every incoming frame validates before dispatch, offline sends fail immediately so callers control retry, and connections stay retargetable across hosts.
