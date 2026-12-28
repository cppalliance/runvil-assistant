# Reproduce an onboarding bug in a Windows app

Keep the app visible and ask “Use `@Computer` to open the test window, advance through onboarding and tell me the first screen that differs from the mockup.” Approve that app. After a fix, repeat the same steps and compare the same screen. Stop if input goes to the wrong window.

Source: [OpenAI Computer Use](https://developers.openai.com/codex/computer-use/)

## What the reference documents

### Choose and enable control

The desktop app offers Computer Use on Windows and macOS in supported regions. Use a dedicated plugin or MCP server for structured data or repeatable operations and the built-in browser first for local web apps. Visual control fits UI-only bugs, settings, desktop or simulator testing, otherwise inaccessible data and workflows spanning apps. The guide suggests GPT-6.3 Astra for difficult visual comparisons. The same permissions apply regardless of model.

1. In ChatGPT select a thinking effort above Instant in the message box, or start from Codex.
2. Open Settings > Computer use > Control > Any App. Choose Install and follow prompts if needed, then turn on the switch if off. Some builds use a Computer Use plugin setup page. If Any App is missing, check workspace policy. Separate browser or individual app controls cover only those targets.
3. Mention `@Computer`, mention the target with `@AppName`, or ask for Computer Use directly. Name the app, window and flow. Review each target before allowing control.
4. Choose Allow with Enter, Cancel with Esc, or Always allow for future tasks when permitted. Review or revoke saved choices under Always-allowed apps in Computer use settings. Sensitive or disruptive actions may trigger additional prompts. Administrators can restrict apps and whether approvals can be saved.

### Windows foreground and policy

Keep the target visible on the active desktop. The agent moves the pointer and types in the foreground. Stop or take over before using that session yourself. A task that continues while you step away requires an unlocked device and internet connection. The guide describes checking progress or steering from a phone, or running the desktop app inside a Windows VM to isolate input. A different browser can separate browser activity, but Windows input still uses the foreground.

Codex stores local Windows decisions in `$CODEX_HOME/config.toml` under `[computer_use.windows]` in `always_allowed_app_ids`. Use the identifier reported by Computer Use, such as `mspaint.exe` for a desktop app or an app user model ID for a packaged app. Other apps prompt. Remove an entry in settings to revoke it. Older allow entries migrate from `$CODEX_HOME/computer-use/config.toml`. The old denied list falls outside the current schema. Managed `requirements.toml` can disable the feature with `[features].computer_use = false` independently of local choices.

### Platform differences

macOS supports scoped background tasks. Screen Recording allows viewing and Accessibility allows interaction. Check System Settings > Privacy & Security for Codex Computer Use if either fails. These system grants are separate from approvals inside the app.

Locked use is a Mac opt-in under Settings > Computer Use. It installs an Apple authorization plugin for a trusted active turn started from a connected device after lock. A short authorization window covers one temporary unlock. All displays stay covered and local use is blocked. Outside that window the user may need to unlock manually. Local pointer or keyboard input relocks the Mac and suspends automatic unlock until manual unlock. Windows requires an active unlocked foreground session.

### What the user is exposing

The allowed app can expose visible content, screenshots, files open in the window, menus, keyboard and clipboard state. ChatGPT data controls cover processed content including screenshots. Close unrelated sensitive apps. Stay present for credentials, account, security, privacy, network or payment changes. Signed-in browser actions can count as the user’s own. Treat displayed instructions as untrusted and review submissions.

The feature excludes terminal automation, self-control of ChatGPT, administrator authentication and approval of system security or privacy prompts. File reads, edits and shell commands retain their sandbox and approval rules. A desktop edit may first appear in review after saving to a tracked project file.

## Proposed Windows Runvil Assistant behavior

Tauri hosts the desktop window and Axum serves the TypeScript SPA. The independent Rust harness uses Runvil model capabilities, inference and MCP plugin services. Exclude `runvil-engine` and `runvil-harness` from the entire dependency graph. Enable visual control only when the selected model can use the observation format and a compatible Windows plugin is available. Keep model names and account restrictions outside shared UI logic.

Rust owns the foreground session and grants one turn control at a time. Show the target and the foreground consequence before starting. Resolve the reported app ID and window, check managed restrictions and exclusions before local grants, and persist only an explicit permitted Always allow in Assistant settings. Keep Codex configuration separate. Require fresh approval for a new app, even when launched by the first. Bind a sensitive decision to the displayed action and target.

Before each capture and input, verify the same active desktop, visible window and app identity. Pause on lock, obstruction, manual takeover, changed focus or a system prompt. Discard queued input and stale coordinates. Resume only after the user restores the target, returns control and a new observation confirms the expected state. Require manual handling of privileged prompts. Treat a dispatched click as an attempt until the next observation verifies the outcome.

Send ordered activity, prompts and results over the Axum socket with stable thread, turn and item IDs. Losing the control view pauses foreground input while Rust retains the turn and pending decision. Reconnect restores the same question. Stop releases input ownership, cancels outstanding actions and reports the last confirmed screen and any uncertain changes. Keep screenshot content out of ordinary logs.

## Acceptance tests

- With only browser control enabled, request Calculator. Verify setup is required. Enable Any App and press Esc at the Calculator prompt. Verify zero captures or clicks. Retry with Enter and verify a later task asks again.
- Always allow a packaged test app, restart and verify its reported ID still matches. Open a second app with the same title and require approval. Revoke the first grant and verify it prompts. A managed disable overrides saved grants.
- Minimize the window after capture, switch desktops or lock Windows before a click. Verify zero input reaches the replacement window. Restore the target, return control and verify a fresh capture before clicking.
- Disconnect during approval and reconnect. Resolve the original request once. Stop immediately after a Save click and verify input stops, the save remains unconfirmed until checked and the task never repeats Save automatically.
- Present an administrator dialog or a terminal from an approved app. Verify control stops for manual intervention. Save a tracked change manually and verify review reflects the disk change independently of the screen observation.

Verify that the Windows plugin can isolate observations to the approved target and stop pending input on takeover. If either guarantee fails, keep control unavailable for that target.
