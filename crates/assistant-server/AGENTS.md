# assistant-server

Compile `ui/` in `build.rs`, serve embedded assets and coordinate authenticated WebSocket clients and profile writers. Leave execution to `assistant-threads` and client shells to their owners, never adding interactive host desktop prompts. Enforce loopback, exact Host and WebSocket Origin, and restricted writes. Restore subscriptions before replay; require catch-up before decisions, never resend commands automatically, keep Stop responsive, preserve writer leases and leave corrupt data untouched.
