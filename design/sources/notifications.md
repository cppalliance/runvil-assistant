# Catch a permission request while working elsewhere

Start a review, switch to another Windows application and wait for a command to need approval. Open the alert to inspect the request. If Windows suppresses the alert, return through Activity and answer the same request there.

Source: [Notifications](https://developers.openai.com/codex/notifications).

## Documented behavior

Desktop Settings offers three choices for turn-completion alerts: never, only while the app is in the background, or always. Permission alerts and question alerts have separate on or off controls. The operating system may request permission for the desktop app to send notifications. The page lists the choices without specifying their initial values.

When Activity is available, select the sidebar bell or toggle it with Ctrl + Alt + U on Windows or Cmd + Option + U on macOS. It lists unread chats, running chats and chats waiting for a response. The available filters depend on the current surface and can include Work, Chat, Pinned and Scheduled. Mark all as read clears unread items.

Other surfaces use different controls:

- Web: Settings > Notifications lists categories and channels available to the account. Push, email and SMS depend on category and account. Manage tasks in task notification settings opens Scheduled.
- CLI: advanced configuration controls when the terminal interface emits notifications and whether to run an external program on turn completion.
- IDE: follow activity in the open chat. Configure `notify` on the connected Codex host to run an external program on completion. The host owns that setting.

## Proposed Windows Runvil Assistant behavior

Use background-only completion and enabled permission and question alerts as provisional first-run choices pending desktop verification. Keep them independent. Never for completion still allows a request for input. Windows delivery permission applies after these preferences. If blocked, explain where to restore Windows permission while preserving the user's choices and Activity history.

The independent Rust harness uses Runvil inference and plugin services, excluding both engine and harness crates directly and indirectly. It records typed completion, permission and question events with stable identities. Tauri checks application foreground state at event time and requests Windows delivery once for each eligible event. Use a generic alert with an opaque target so commands, answers and file contents stay inside the app. A disconnected socket, a tool finishing or a stopped animation cannot establish turn completion.

Axum serves the TypeScript SPA and streams thread state over the loopback WebSocket. Derive Activity rows from unread position, execution state and outstanding requests independently. Keep one row per chat even when several conditions apply. Offer filters only for supported categories. The bell and shortcut toggle the same view and restore focus on close.

Opening an alert focuses the thread and resolves its item against current state. A stale alert leads to the recorded outcome. Opening, dismissing or marking read never answers a request. Mark all as read records a cutoff for the current account so later events stay unread. Restore Activity on reconnect without reissuing old alerts.

## Acceptance tests

1. Finish a turn in foreground and background for each preference. Expect zero alerts for never, only the background event for background-only and both for always. With completion disabled, toggle permission and question controls separately and check each event independently.
2. Deny Windows notification permission. Trigger an approval, toggle Activity with Ctrl + Alt + U and inspect the pending command. Restore Windows permission and verify only future eligible events alert.
3. Mark all as read while one chat runs, another waits and a later result arrives. Running and waiting remain visible, the new result stays unread and the pending decision retains its identity.
4. Answer a question in the chat, reconnect and open its old notification twice. Expect the recorded answer, one submitted response and zero repeated alerts. If the thread is inaccessible, show that outcome without opening another conversation.
