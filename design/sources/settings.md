# Make the next message behave as expected

I want Enter to insert a line while I write a long request, Ctrl+Enter to send it and follow-ups to wait until the current run finishes. I open Settings, change General, then try both keys in the same chat.

Source: [Settings](https://developers.openai.com/codex/reference/settings), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/reference/settings).

## Reference: preference inventory

Open Settings from the app menu, with Ctrl+comma on Windows or Cmd+comma on macOS. The page shows available choices and examples. It leaves most initial selections unspecified.

### Input, shortcuts and notifications

- General supports Enter to send, requiring the modified Enter only for multiline prompts, or requiring it for every prompt. The modifier is Ctrl on Windows and Linux, Cmd on macOS.
- Follow-up behavior chooses between steering work already running and waiting for the next run. Prevent sleep while running keeps local chats working unattended on macOS and Linux.
- Keyboard Shortcuts lists commands, edits bindings and restores defaults. Search by command name or switch to keystroke search and press the combination. See [Commands](commands.md) for platform defaults and focused-view conflicts.
- Notifications controls when to announce turn completion and whether the app should ask for notification permission.

### Profile

- Activity insights cover lifetime tokens, peak tokens, streaks, longest task and token activity. Edit picture, display name and username. Save a profile card highlighting usage. Consumer ChatGPT plans support card sharing.
- Eligible personal plans show Invite a friend in the profile menu. Eligible Business users see Invite a coworker. Eligibility, limits and rewards depend on current account terms.

### Appearance

- Choose Light, Dark or System. The light and dark editors each include a preview, theme selection, Import and Copy theme for sharing, accent, background, foreground, UI font, code font, translucent sidebar and contrast.
- The Codex example shows light accent `#0285FF`, background `#FFFFFF`, foreground `#0D0D0D`, contrast 45. Dark shows `#339CFF`, `#181818`, `#FFFFFF`, contrast 60. Treat these as reference examples until verified against a fresh install.
- The alternative example pairs Catppuccin light (`#8839EF`, `#EFF1F5`, `#4C4F69`) with Dracula dark (`#FF79C6`, `#282A36`, `#F8F8F2`) and shows Inter for the dark UI. The example font stacks are clipped.
- Use pointer cursors changes hover over interactive elements. UI font size and Code font size are independent base sizes, both illustrated at 14 px. Code size applies across chat and diffs. [Troubleshooting](troubleshooting.md) also identifies the shared code font in review and terminal.

### Browser and Computer Use

- Browser installs or enables the bundled Browser plugin, sets up the extension and manages access. Under Agent permissions, set defaults and exceptions for individual web origins. Browse, Download and Upload have decisions including Requires approval, Always allow and Block. Removing a custom rule restores the defaults. Organization policy can restrict the choices.
- Computer Use reviews desktop app access and related preferences after setup. On macOS revoke system access under Privacy & Security through Screen Recording or Accessibility.

### Personalization and chat management

- Edit personal instructions in `AGENTS.md` for the selected machine. Repository instructions can apply alongside them.
- Suggested prompts surfaces context-sensitive follow-ups and unfinished tasks at startup or on return. Under Personalization, Enable Codex memories allows useful context from earlier chats to inform later work where available. Individual chats have separate controls.
- Archived chats lists dates and project context. Unarchive restores a chat. An active chat can also pop out into a separate window next to another app. Always on top keeps that window visible while another app has focus.

## Proposed Windows Runvil Assistant behavior

Keep the composer mounted when opening Settings. The TypeScript SPA owns focus, draft and theme preview. Tauri owns pop-out windows, topmost state and Windows notification requests. Axum serves the SPA and transports typed preference updates. The independent Rust harness uses Runvil services for inference, model capabilities and plugin operations. Exclude `runvil-engine` and `runvil-harness`, including indirect dependencies.

Keep one authoritative saved value per scope. Share app preferences across windows, key personal instructions by selected machine and resolve per-chat memory choices inside the allowed policy. Save each validated change atomically. On a failed write, show the last applied value, retain the attempted edit for retry and keep other preferences usable. Check the machine and file revision again before replacing instructions.

Resolve send behavior from the text at the keystroke, after input composition ends. Attach steering to the observed turn ID. If that turn finishes before acceptance, keep the message available for explicit submission. Queue a waiting message once and restore its position on reconnect.

Evaluate browser actions independently in Rust at dispatch. Apply mandatory policy first, then eligible exceptions, then defaults. Ask before an undecided operation. Installing a plugin, enabling the extension or allowing Browse leaves Download and Upload subject to their own decisions. Show account and device controls only where corresponding Runvil or Windows services support them.

### Acceptance tests

1. Try one-line and multiline drafts under all three send settings. In multiline-only mode, Enter sends one line, inserts a newline in multiple lines and Ctrl+Enter sends either. Confirm a composed character with Enter and verify the prompt stays editable.
2. Queue a follow-up, disconnect, then finish the turn. Reconnect and count one next turn. Repeat in steering mode with completion racing submission and recover the unaccepted text.
3. Import a malformed dark theme while System follows light mode. Verify the saved dark theme survives the error. Correct the import and switch Windows to dark. Check both windows, code samples, review and terminal. Reset a binding and verify both windows use the same default.
4. Allow Browse, block Upload by organization policy and require approval for Download. Remove the exception, then repeat all three actions. Expect effective defaults subject to policy. Deny Windows notification permission and verify completion remains visible in chat.
5. Change machines while editing instructions, then attempt to save the old edit. Expect a target mismatch and a recoverable draft. Unarchive a dated chat and confirm the original project. Pop it out, enable Always on top, close the pop-out during work and return to the same running turn.
