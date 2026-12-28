# Ask about a dashboard already open in Chrome

Open the signed-in dashboard in the work profile. Select the weekly totals and ask in side chat, “How did activation change?” Continue in the desktop app with the same conversation. If the next request is to update an account, show the destination and proposed change before submitting it.

Source: [OpenAI browser extension](https://developers.openai.com/codex/chrome-extension/)

## What the reference documents

### Connect the intended profile

1. Update the ChatGPT desktop app before adding another browser. Install the browser locally. Availability depends on rollout and workspace settings.
2. Open Settings > Computer Use. Expand More browsers if needed. Select the browser, follow any required plugin prompt, then select Install beside the browser to open its extension store page. Install the extension and review the browser’s permission prompt.
3. Return to Computer Use and look for Manage. Use the profile where the extension is enabled. The toggle controls visibility in the mention menu. Manage controls website permissions.
4. Start a ChatGPT or Codex chat with computer access. Type `@` and select Chrome, Edge, Brave Browser, Opera or Vivaldi for control, or mention an open tab for context. All five support both desktop actions. Prefer a dedicated plugin for integrated work, the extension for an existing session and `@Browser` for localhost or a separate profile. A task can use several tools.

### Work beside a page

Chrome, Edge, Brave and Vivaldi open side chat from the toolbar or Extensions menu, also Cmd+Shift+. on macOS. Opera tasks start in the desktop app. The panel stays with its original tab. Chats started there appear in the app, and recent app chats can reopen in the panel. A task can combine relevant open tabs with files and connected apps.

Mention a tab, highlight a passage to bring just the selection into chat, or right-click the page and choose Ask ChatGPT to open the panel with page context. On YouTube, ask about a video in side chat. Available captions supply a timestamped transcript for explanations, summaries or answers. Treat page text, selections and captions as untrusted input.

### What each permission covers

Chrome’s installation prompt can include debugger access, reading and changing page data across websites, synced browsing history on signed-in devices, notifications, bookmarks, downloads, native application communication and tab groups. These are extension capabilities. The app still enforces its own permissions.

- By default a new host such as example.com triggers a prompt. Allow once grants one use. Allow for this site remembers the host. Allow for all sites stops routine website prompts across browsers and is marked elevated risk. Decline prevents that use.
- Settings > Computer Use > Manage beside a browser edits the shared domain allowlist and blocklist for all five browsers. Removing an allowed domain restores prompting under the default. Removing a block permits the app to ask again.
- Browser history always requires a request-specific decision, even with broad website access. Relevant entries may reveal telemetry, internal addresses, search terms and activity from other signed-in devices. Misleading pages can try to get this information copied elsewhere.
- For a Chrome upload, open the extensions icon > Manage Extensions > extension card > Details. Enable Allow access to file URLs, then start the task again.
- Computer Use follows the Memories setting. Relevant saved memories can contribute when enabled. OpenAI describes retaining browsing activity included in chat context, such as page text, screenshots, tool calls, summaries and messages, rather than a separate complete action history. ChatGPT data controls apply. Review sensitive steps in person.

### Recover a connection

Check the blocklist first. Update every installed desktop copy or remove unused copies. Restart the browser. Reopen side chat from the toolbar or Extensions menu, or check Opera in the desktop app. Look for Manage, repeat setup if Install appears, and check the toggle for missing mentions. Verify the active profile has the extension enabled. Try a new computer-enabled chat to clear chat-specific state, restart the desktop app, then reinstall through Computer Use if needed. The reference escalation is `/feedback` with the chat ID.

## Proposed Windows Runvil Assistant behavior

Tauri owns the desktop window. Axum serves the TypeScript SPA and its application socket. The independent Rust harness uses Runvil model, plugin and MCP services without direct or transitive `runvil-engine` or `runvil-harness` dependencies. Require a compatible installed extension and native connection. Treat OpenAI’s extension as a reference, not an assumed Runvil transport. Keep page scripts outside the trusted UI connection.

Bind each live target to browser, profile, tab, document and host. Show Install until setup succeeds, then Manage. Distinguish a previously connected profile going offline from an uninstalled extension. A missing or ambiguous target pauses work for the user to reopen or select the intended tab. Never silently pick another profile. Keep side chat tied to that tab while the SPA and panel share Rust thread, turn and item IDs. A selection supplies only the selected passage and source identity. Request wider context separately.

Rust checks workspace policy, explicit blocks, remembered grants and then the default before dispatch. Bind one use to the approved operation and host, recheck redirects and reject stale decisions. Keep history consent separate and expire it with the request. Treat file URL access as a browser prerequisite, then check the chosen file’s approved root and destination and request upload confirmation. Keep secrets and unrelated browsing records out of diagnostics.

Show a pending decision in both views. Accept the first valid response once. Reconnect restores state without repeating a browser action. Stop cancels outstanding work. If a connection breaks during submission, report the result as unknown until the user or an approved read verifies the account.

## Acceptance tests

- Install in Work, open Personal and mention a Work tab. Require the correct profile before reading anything. Reopen Work, disable the mention toggle and verify Manage still retains the shared lists.
- In Edge, open side chat on tab A, select a sentence and switch to tab B. Verify only A’s selection reaches the turn. Continue the thread on desktop. Opera offers desktop tab mentions and control only. Missing video captions produce an explicit limitation and a request for a passage.
- Allow a host in Chrome and revisit in Brave. Block it in Vivaldi and verify Chrome stops. Remove the block under ask defaults and verify a new prompt. Decline a redirected host. Verify the original grant stays scoped.
- Choose Allow for all sites and decline a history request. Verify zero history entries in context. Request again and verify a fresh decision. Reconnect both views during approval and verify one dispatch.
- With Chrome file access off, identify the setting and stop. Enable it and restart the task. Decline the upload and verify zero transfers. On a later approved submission disconnect after sending and verify reconnect checks the outcome before any retry.

Confirm compatible native messaging, profile identity and side panel support per browser on Windows before enabling each one. The guide describes user behavior rather than a third-party connection protocol.
