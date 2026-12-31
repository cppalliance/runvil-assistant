# transport

Tests socket handshake framing, exhaustive wire decoding, replay envelope validation, reconnect backoff exhaustion, and connection status banners in memory. It refuses to depend on real loopback servers, browser windows, or turn-cursor state suites. Deterministic socket and timer stubs verify that malformed or out-of-phase frames close the connection immediately and offline sends report rejection synchronously.
