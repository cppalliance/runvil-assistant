# transport

Test WebSocket handshake framing, exhaustive Zod wire decoding, replay envelope checks, reconnect backoff exhaustion and connection status banners with cross-chat approval jumps. Leave real Axum sockets and WebView2 reload behavior to `ui/test/transport/`, and replay cursor progression to `ui/unit/turns/`. Stub `WebSocket` and timers deterministically, verify malformed or out-of-phase frames close the socket immediately, and confirm `transmit` returns `false` while offline.
