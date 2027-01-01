# runvil-assistant

Launches the local desktop window and system tray, coordinates single-instance CLI control, scopes native webview capabilities, displays alerts, and runs client file and folder dialogs. It refuses to own conversation state, inference, or persistence outside the embedded server. Closing the window destroys the webview while keeping the loopback server alive in the tray until explicit quit or idle auto-exit. Invalid profile overrides abort startup and hidden test runs stay isolated.
