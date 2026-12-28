# Finish a migration while taking feedback

Convert the checkout code to strict TypeScript, preserve behavior, avoid explicit `any` and pass all tests. Halfway through, ask what caused a failure. Expect an explanation followed by continued work against the same completion criteria.

Source: [Long-running work](https://developers.openai.com/codex/long-running-work).

## Documented behavior

### Persistent mode on desktop

Persistent mode starts off. Enable it in Settings > General to reveal the infinity button in the model picker. Open the picker below the prompt, choose GPT-6.3 Astra and select ∞ beside the reasoning slider. The picker reads Persistent and reasoning effort becomes fixed. Describe the desired result and send. Extra iterations can substantially increase token consumption and bring usage limits forward.

On supported models `/persistent` and `/goal` enable the same mode. `/goal` followed by a request still works. The original goal workflow used reminders between turns. Persistent mode can incorporate feedback, answer questions and return to remaining work in the same turn, with the usual approvals. The user manages one task rather than a second goal.

Examples include migrating a reference app feature by feature to native Kotlin and Swift apps or inspecting successive renders and refining lighting and geometry from another camera angle. One visual example took about 25 minutes in Persistent versus 7 in Ultra. Those are examples, not expected durations.

For monitoring, specify what to check, how to respond to a change and when to stop. Resting means the task remains open between checks with zero model tokens spent during the wait. Resuming automatically to check or act uses tokens again.

### Goal mode and other platforms

When Persistent is unavailable, `/goal` starts Goal mode. The text supplies both the opening prompt and the completion criteria. If those are unclear, use `/plan` first for an interview about constraints and measurable success. State the outcome, required tools, compatibility limits or approaches to avoid, and verification through tests, measurements or review.

- Desktop: the progress row above the composer supports pause, resume, edit and clear. The paused example shows the goal and elapsed time. Add context or constraints in follow-ups. A side chat can request a recap or explanation without interrupting the main work. Pause before an expected connection loss and resume afterward.
- CLI: enter `/goal` in the interactive session. Steer or ask for a recap in that session. IDE: use `/goal` in the open workspace's chat, continue there and keep the workspace available.
- Web: consider higher reasoning effort. Supply the outcome, limits and review criteria in the prompt. Continue in the same chat for corrections and status. Group related chats and sources in a project.
- Independent chats can run concurrently with separate contexts, goals and results. Avoid competing writes to files or connected sources. Use separate worktrees for parallel code edits. The desktop guidance identifies Prevent sleep while running for Mac and system notifications for input or review.

Goals retain the sandbox and approval policy and pause for decisions. An automatic reviewer may assess eligible requests within those bounds.

## Proposed Windows Runvil Assistant behavior

Tauri owns Windows lifecycle and power events. Axum serves the TypeScript SPA over loopback and relays typed WebSocket actions. The independent Rust harness uses Runvil inference, capability and plugin services, excluding engine and harness crates even transitively. Resolve the picker and slash commands through one capability check. Expose fixed effort only for supported Persistent operation. For unsupported `/persistent`, keep the draft and explain the available Goal path.

Store the mode, current criteria, verification results and unfinished steps with the thread. Preserve them during context compaction. For Persistent work keep one turn through feedback and timed waits. Store the next check time and stop condition before resting. A timer wakes the task, never the webview animation. For Goal mode evaluate outstanding criteria between turns and schedule another turn only while the goal is active. Missing proof leaves work incomplete.

Keep deliberate pause, waiting for a decision, timed rest, blocked progress and completion distinct. Pause stops new dispatch after in-flight work settles. Resume checks policy and pending decisions before continuing. Editing criteria invalidates superseded checks. Clear ends goal-driven continuation while retaining the transcript and completed effects. Stop cancels owned work and future checks for that turn. A socket loss only detaches the view. After process interruption reconcile recorded tool outcomes before any retry.

## Acceptance tests

1. With the setting off, verify the picker omits ∞. Enable it with a capable fixture and exercise both commands and the button. Each reaches one Persistent turn with fixed effort. Switch to a Goal-only fixture and check `/goal` exposes the progress row.
2. Ask for an explanation during step two. Verify the answer and step three share the original Persistent turn. Fail the last test and exhaust the usage allowance. Show the failure and unfinished criteria. Resume after allowance returns without repeating completed edits.
3. Advance a fake clock through Resting. Expect zero inference calls until the scheduled instant, then one check. Stop during the next rest and advance past its deadline. Expect zero further calls.
4. Disconnect during approval. Reconnect to the same request and deny it. Verify the protected command stayed blocked. Pause, edit the goal to require another test and resume. Require new proof before completion. Clear and confirm further reminders cease while prior results remain readable.
