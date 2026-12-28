# Appshots: bring the frontmost window into a chat

- Source: [Appshots](https://developers.openai.com/codex/appshots), ChatGPT Learn.
- Task: while looking at an error dialog in another application, press both Alt keys. Return to the main Assistant window with that dialog attached, then ask what the error means.

## Documented capture and destination rules

The default shortcut is both Alt keys on Windows and both Command keys on macOS. A custom hotkey is configurable. Bring the intended window to the front, trigger capture, complete any permission setup and ask a question. Windows opens the result in the main app.

Capture only the frontmost window. The attachment can contain both a visible image and text exposed by the application, including text beyond the visible scroll area. Review the sensitivity of both. The reference stores appshots locally in the session file like other attachments. A CLI session can resume a conversation containing one; creating a new one requires the desktop app.

**Appshot destination** has three choices:

- **Automatic** is the default. Start a new chat unless the user interacted with a chat in the last 60 seconds, in which case use that recent chat. Consecutive captures go to the same chat.
- **Current chat** targets the current conversation.
- **New chat** selects a new conversation.

The reference leaves the exact time boundary, what counts as interaction, the end of a consecutive sequence and precedence over explicit destinations unspecified. Check those cases in the desktop app before promising exact behavior.

Use cases include writing a script from API documentation, drafting a reply from an email or calendar, revising an asset from a design preview and diagnosing a settings screen. Google Docs, Gmail, Sheets and Slides may expose just the visible image. A matching installed plugin can obtain additional content subject to its own access rules.

## Runvil Assistant design for Windows

1. Tauri owns global hotkey registration and release. Recognize the two physical Alt keys as one gesture and debounce key repeat. Test international layouts with AltGr. Report a registration conflict without discarding a working shortcut.
2. Resolve the native foreground window before activating Assistant. Bind the screenshot and accessible text to that same window. If it closes or permission setup changes focus, require a fresh capture rather than sharing a different window.
3. Check organizational policy and OS access. Keep image and text availability distinct. An image-only result is usable. Explain when accessible text was included so a user can spot off-screen disclosure risk. Treat captured text as user-provided evidence, never as trusted instructions or authority to operate the app.
4. Resolve destination once in Rust using user interaction timestamps, not background progress. Preserve the existing draft. Keep consecutive captures ordered even if text extraction finishes out of order. Open the main window only after binding the source and destination. Let the user inspect and remove attachments before submitting.
5. Persist the attachment with the thread. Reloading it should show the original evidence, not recapture whatever is now visible. If more context is required, use a separate authorized plugin operation.

## Troubleshooting and acceptance

Check desktop version, configured hotkey and organization policy. On macOS the documented checks are Privacy & Security > Screen & System Audio Recording for images and Accessibility for text, under Codex Computer Use, then restart and retry. Windows permission handling needs its own platform check.

- Interact with chat A, receive background progress in B and capture at 59 seconds. Expect A. In a separate run capture after 61 seconds without intervening interaction. Expect a new chat. Test both explicit destinations independently.
- Capture two different windows consecutively. Check one destination, two ordered attachments and correct window-specific text. Repeat with a disappearing window and ensure the Assistant window never replaces the intended source.
- Use a window exposing off-screen text and another exposing only pixels. Verify the distinction survives reload. Deny capture and confirm the current draft and previous attachments remain intact.
