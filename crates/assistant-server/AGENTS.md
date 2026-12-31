# assistant-server

Serve the packaged interface and coordinate authenticated clients. Leave execution and windows to their owners. Enforce loopback, exact Host and WebSocket Origin, and restricted assets and writes. Restore subscriptions before replay; require catch-up before decisions and never resend commands automatically. Verify existing reconnect behavior before adding clients. Keep Stop responsive during background work. Preserve writer leases across failures and leave corrupt data untouched.
