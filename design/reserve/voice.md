# Voice: talk to a task while it works

- Source: [ChatGPT Voice](https://developers.openai.com/codex/features/voice), ChatGPT Learn.
- Task: start a test run by typing, ask aloud which tests failed, then direct the same task to investigate one failure. Keep the conversation, selected model and permissions intact.

## Documented interaction

Open an existing task and select **Start voice chat**, or choose **Start new voice chat** in a new chat or task. On first use grant microphone access, choose a voice and, on macOS, review screen context. Settings > Voice > Voice chat hotkey provides a shortcut. Select **Stop voice chat** to end the conversation. Reopen a previous voice chat and start voice again to resume it.

Live conversation supports interruption during a spoken response, follow-ups and changes of direction. Dictation instead produces prompt text to review before sending. Keep both entry points distinct. A task that began with typing can support voice later. Voice uses that task's context and selected model for work.

Voice can start separate tasks for longer jobs, send instructions to existing tasks, check progress, and report blockers and results while conversation continues. The user can ask to speak directly to the task running tests, then return to the previous task. The target must support voice and be available on a connected host. Task permissions still apply.

The reference uses GPT-Live and allows one active voice chat across all desktop windows. Availability depends on plan, rollout, workspace and host version. The page lists Plus, Pro, Business, Edu and Enterprise, with two weeks of early access for Edu and Enterprise before default availability. Existing-task support rolls out separately. Paired iOS clients can use a desktop host. See [mobile](mobile.md).

On macOS, Settings > Voice > Screen context allows a spoken request to capture the frontmost window. The organization can disable this. Screen & System Audio Recording and Accessibility permissions may be needed. An [appshot](appshots.md) can include text outside the visible scroll area. This voice integration is documented for macOS; Windows appshot availability alone does not establish parity.

## Runvil Assistant design

Give Rust one application-wide owner for microphone capture and playback. Route the hotkey and both SPA actions through it. Resolve voice transport support separately from the selected task model's capabilities. Keep the task's inference and plugin execution in Assistant's existing loop. A voice service can interpret speech without replacing that loop.

Track the active conversation, current target thread and previous target separately. Resolve a switch before changing the target. If two tasks fit a spoken description, ask which one. Tag progress with its source thread so a delayed result cannot redirect the next utterance. Bind a spoken instruction to the target confirmed when it was submitted. Route instructions for active turns through steering, and keep approval requests tied to their original operations.

Interrupting speech should stop playback. Ending voice should release audio resources. Stopping the underlying task requires a distinct task action. This separation is a proposed Windows policy because the reference describes these interactions without defining cancellation races.

## Acceptance checks

1. Start voice simultaneously in two windows. Exactly one acquires the microphone. Deny first-use permission, restore it and retry without creating a second task.
2. Interrupt a spoken update, steer the test task and end voice. Verify the instruction arrives once, work continues and an outstanding approval stays pending.
3. Switch to a connected task, receive an update from the original task, then return. Disconnect the destination before another switch and verify the previous target remains usable.
4. Check app and host versions, account eligibility, workspace settings, microphone permission and another active session independently. When an existing task cannot use voice, preserve typed input and offer supported new-chat or dictation paths.
