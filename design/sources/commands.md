# Find a chat and act on the right view

I want to reopen the chat about `fix/login-redirect`, find a phrase in it, then copy its working directory. Search chats gets me to the thread. Ctrl+F searches inside it. Ctrl+Shift+C should copy a directory from chat but a URL from a focused browser.

Source: [Commands](https://developers.openai.com/codex/reference/commands), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/reference/commands). The inventory below describes documented defaults. Some commands depend on the active view or available features.

## Reference: Windows and Linux

The platform picker lists macOS, Windows and Linux. Linux uses Super in place of Win below. Experimental native Wayland can affect shortcut handling.

### App and window

- Ctrl+Shift+P or Ctrl+K opens the command menu. Ctrl+comma opens Settings. Ctrl+/ opens Keyboard Shortcuts. Ctrl+O opens a folder where local folders are available.
- Ctrl+[ or Mouse Back goes back. Ctrl+] or Mouse Forward goes forward.
- Ctrl+plus, Ctrl+equals or Ctrl+numpad plus increases font size. Ctrl+minus or Ctrl+numpad minus decreases it. Ctrl+0 or Ctrl+numpad 0 resets it.
- Ctrl+B or Ctrl+Shift+S toggles the sidebar. In Codex, Ctrl+J toggles the bottom panel, Ctrl+backtick toggles the terminal and Shift+Esc clears all unread indicators. With terminal focus, Ctrl+L or Ctrl+K clears the terminal.
- Ctrl+Z undoes the last app action. Ctrl+Y or Ctrl+Shift+Z redoes it.
- Ctrl+W or Ctrl+F4 closes the current tab or window. Ctrl+Shift+T reopens a closed tab. Ctrl+Alt+W closes other tabs. F11 toggles full screen. Ctrl+Q quits.

### Chats

- Ctrl+N or Ctrl+Shift+O starts a chat. Ctrl+Alt+O starts a standalone chat in Codex. Ctrl+Shift+N starts a temporary chat in ChatGPT only.
- Ctrl+Shift+A archives, Ctrl+Shift+U marks unread, Ctrl+Alt+P pins or unpins, Ctrl+Alt+R renames. In Codex, Ctrl+Alt+S opens a side chat and Ctrl+Alt+A goes to the next chat needing attention.
- Search chats starts unbound. Expanded matching, when available, also searches message content and Git branch names. Ctrl+F finds text only in the open chat. Ctrl+G selects the next match and Shift+F3 the previous one.
- Ctrl+Shift+Tab, Ctrl+Shift+[ or Ctrl+Page Up selects the previous chat or tab. Ctrl+Tab, Ctrl+Shift+] or Ctrl+Page Down selects the next.
- Ctrl+Alt+1 through 6 opens a recent chat by position. Ctrl+1 through 9 goes to the corresponding chat.

### Composer and modes

- Ctrl+Shift+M selects effort. Alt+M opens recent models. Ctrl+Alt+Shift+O opens the project picker.
- Up restores the previous prompt in an empty composer. With an approval request open, Enter approves and Esc declines.
- Alt+3 switches to Codex. Ctrl+Alt+U toggles Activity when available.

### Workspace and browser

- Win+Shift+D runs environment action 1 if a primary action exists. Codex uses Ctrl+P to search files, Ctrl+Shift+E to toggle the file tree and Ctrl+Shift+G to open review.
- Ctrl+Alt+B switches between chat and tabs in full view and shows or hides tabs in split view. Ctrl+Shift+B cycles full view, split view and hidden tabs. Ctrl+Shift+F enters or exits full view, distinct from window full screen.
- Ctrl+T opens a built-in browser tab where supported. Ctrl+L goes to a line or focuses the address bar according to focus.
- With browser focus, Alt+Left and Alt+Right navigate back and forward. Ctrl+R reloads, Ctrl+Shift+R bypasses cache and Ctrl+Shift+C copies the URL. Ctrl+Shift+period switches between browsing and commenting where commenting is available.
- Ctrl+Alt+L copies a chat deep link. Codex uses Ctrl+Alt+Shift+C for the conversation path and Ctrl+Shift+C for the working directory.

### macOS differences

For the same actions above, replace Ctrl with Cmd and Alt with Option except as follows. Mouse navigation and unmodified keys stay the same.

- Increase uses Cmd+plus or Cmd+numpad plus. Redo uses Cmd+Shift+Z. Close uses Cmd+W. Full screen uses Cmd+Ctrl+F. Toggle terminal with Ctrl+backtick. Clear it with Ctrl+L or Cmd+K.
- Previous find match uses Cmd+Shift+G. Previous chat or tab uses Ctrl+Shift+Tab, Cmd+Shift+[ or Cmd+Option+Left. Next uses Ctrl+Tab, Cmd+Shift+] or Cmd+Option+Right.
- Select effort with Ctrl+Shift+M, open recent models with Ctrl+Cmd+M, start voice chat where available with Ctrl+Shift+V and switch to Codex with Ctrl+3.
- Run action 1 with Cmd+Shift+D, open review with Ctrl+Shift+G, navigate the browser with Cmd+Left or Cmd+Right. Press both Command keys together for an Appshot. Its global binding lives in Settings > Appshots.

Settings > Keyboard Shortcuts lets users search by command name, switch to keystroke search and press a combination, customize bindings or restore defaults. Composer actions are listed in [Slash commands](slash-commands.md).

## Reference: links that open the desktop app

The compatibility scheme is `codex://`. Prefix each route below with that scheme. Encode each query value as a URI component.

- `threads/<thread-id>` opens a local chat by technical ID. `threads/new` starts a local chat with optional parameters. `new` requires at least one of `prompt`, `path` or `originUrl` to act.
- Combine `prompt` for draft text, `path` for an absolute local directory and `originUrl` for a Git remote matching a current workspace root. A valid directory becomes active. Resolve the path first when both selectors appear.
- To mention a plugin, build the complete draft including a mention like `[@Example](plugin://example@openai-curated)` before applying `encodeURIComponent`. Opening the link only fills the composer. After Send, the chat can use the installed plugin. If available but missing, the app asks for installation and required connector setup. Continue resumes that chat. Workspace policy can limit installations.
- `settings` opens Settings and receives unsupported settings paths. `settings/browser-use` opens Browser, `settings/computer-use/google-chrome` opens Google Chrome preferences for computer use.
- `settings/connections` opens remote connections. Append `/computer` for control of this Mac or PC from elsewhere, `/devices` to control other devices or `/ssh` for SSH.
- `settings/connections/ssh/add?name=<ssh-config-host>` looks up a host alias in `~/.ssh/config`. A match adds a managed connection with automatic connection disabled. Both outcomes open SSH settings. A missing alias shows an error there.
- `skills` opens Skills. `automations` opens Scheduled in the creation flow.
- `plugins/install/<plugin-name>?marketplace=<marketplace-name>` opens details or installation from a known marketplace. Only `marketplace` is accepted and required. Use `openai-curated` for the curated catalog. Unknown catalog or plugin opens Plugins.
- `plugins/<plugin-id>` opens details. Curated IDs use `<plugin-name>@openai-curated`. Generated links may include `hostId` for the owning local or configured remote host and `source=manage` to retain the management entry point, available to ordinary users too. Omit both when composing links manually.
- `plugins/<plugin-name>?marketplacePath=<absolute-marketplace-path>` requires an absolute path to the local `marketplace.json`. Add `mode=share` to open sharing.

## Proposed Windows Runvil Assistant behavior

Use one command definition for menu, shortcut label, binding editor and dispatch. The TypeScript SPA resolves the most specific active context first. Capture a binding before normal dispatch. Respect text editing, composition and modal focus. Consume a handled key once across the webview and Tauri window. Keep desktop shortcuts local to the window. Verify OS delivery of Win+Shift+D before promising that binding.

Tauri owns windows and external activation. Keep the registered Assistant scheme a separate product decision so the reference app can keep its links. Parse incoming routes in Rust, validate parameters and resolve identities against the current account and approved roots. Treat a linked path as a selection request and a linked draft as editable input. Neither authorizes tools. Keep unavailable integrations out of the action list.

Axum serves the SPA and transports typed requests over the existing WebSocket. The independent Rust harness checks live thread, turn, approval and environment identities before dispatching through Runvil services and plugins. Exclude `runvil-engine` and `runvil-harness` even transitively. Closing a view detaches it; Stop cancels work.

### Acceptance tests

1. Bind Search chats, restart and reopen a branch match with expanded matching enabled. Find a phrase shared by two threads. Next and previous stay in the open one. Reset the binding and confirm Search chats remains available through the menu.
2. Press Ctrl+K in terminal, composer and keystroke search. Expect one clear, one command menu and one captured combination respectively. Repeat Ctrl+L across terminal, editor and browser. Verify the clipboard changes once per Ctrl+Shift+C and reflects the focused view.
3. Drop the socket after approving, reconnect and press Enter against a stale approval. Restore the pending identity or completed outcome and execute at most once. Declining a current request must leave the draft intact.
4. Open a draft link with encoded punctuation, a valid directory and a different matching remote. Expect the directory and exact unsent text. Deny plugin setup after Send, then allow setup and Continue. Verify the same chat resumes once. Test a missing SSH alias, an unknown plugin and a bare `new` against the fallbacks above.
