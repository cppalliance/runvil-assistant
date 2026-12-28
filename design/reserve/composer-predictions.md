# Composer predictions: suggest a draft after an answer

- Source: [Composer Predictions](https://developers.openai.com/codex/features/composer-predictions), ChatGPT Learn.
- Task: after a summary of project notes, accept a suggestion to draft a team update. Edit the audience and clarify that the launch date remains open before sending.

## Documented interaction

After the assistant finishes responding in a supported desktop thread, a proposed next message may appear in the message box with a Tab hint. **Tab turns the suggestion into editable text. Send remains a separate action.** The user can type immediately instead, including while a prediction is still being computed. An answer can finish without producing a suggestion.

Predictions can continue work, refine a draft or suggest a next step. They use the current thread. Material previously brought into that thread from memory, past work or connected apps can inform the suggestion. Prediction itself does not retrieve memory or contact those apps. It works with memory off. Accepting text establishes neither factual accuracy nor permission to act.

The reference requires an updated desktop app and eligible signed-in account. Plan, model and thread eligibility, enablement controls, limits and billing are delegated to the current Help Center. The illustrated model and example suggestion are not fixed defaults.

## Runvil Assistant design

Use the terminal turn event from [the app server](unlocking-the-codex-harness.md) as the earliest trigger, not a pause in streaming or a completed intermediate message. Rust checks feature settings and provider support. Generate against the permitted thread context without offering tools or starting a visible task. A missing prediction or a service failure leaves normal composition available.

The TypeScript composer owns provisional text separately from the real draft. Associate each request with the thread, completed turn and draft revision. Display only a matching result while the draft is still empty and eligible. Invalidate it on typing, paste, dictation, attachment changes, a new turn, switching threads or disabling predictions. Even typing and then deleting a character changes the revision.

Consume Tab only when the composer has an actionable prediction and a more specific interaction such as a mention picker or input method is not active. Otherwise preserve ordinary keyboard behavior. On acceptance, insert once through the normal draft editing path, place the caret for editing and clear the hint. Preserve the accepted draft on navigation like typed text. Keep provisional text out of saved drafts, transcript history and model input.

## Acceptance checks

1. After the project summary, press Tab. Verify the draft is editable and the harness has received zero submissions. Edit the audience and send. Verify exactly one message containing the edited text.
2. Delay the result until the user has typed, cleared the draft or opened another thread. In each case discard the stale result. Confirm Tab still navigates when a prediction is absent.
3. Return a tool progress message before the final answer. Verify prediction waits for the turn to end. Simulate an unavailable provider and keep the composer usable.
4. With memory disabled, suggest a follow-up using a fact already present in the thread. Verify zero memory lookups, plugin calls or reads from other threads.
