# unit/transport

Test WebSocket handshake framing, Zod wire-event decoding, replay cursor validation, backoff exhaustion and connection status labels in memory. Leave real Axum sockets and WebView2 reload behavior to `ui/test/transport/`. Stub browser `WebSocket` and timers deterministically, verify malformed or out-of-phase frames close the socket immediately, and confirm disconnects never buffer commands.
