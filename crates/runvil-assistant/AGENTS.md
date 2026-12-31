# runvil-assistant

Launches the local desktop window, scopes native webview capabilities, displays startup or shutdown alerts, and runs client file exports. It refuses to own conversation state, inference, or persistence outside the embedded server. The window opens only after the loopback server is ready and restricts navigation and native privileges to that exact origin. Invalid profile overrides abort startup and hidden test runs use isolated profiles.
