# Run an action from the composer

I want to plan a migration, agree on the scope, then let the assistant work while I keep steering it. I type `/plan`, refine the request, then enter `/goal` followed by the agreed task. I need to see which mode started and how to pause it.

Source: [Slash commands](https://developers.openai.com/codex/reference/slash-commands), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/reference/slash-commands).

## Reference: discovery and command inventory

Type `/` in the composer and select a command, or keep typing to filter, for example `/status`. Environment and access affect availability. Enabled skills appear in the same list and `$` explicitly invokes skills. Custom prompts use `/prompts:<name>`.

### Choose where work runs

- `/chat` chooses a project-free chat before starting one. `/project` chooses a project for new chats. `/new` opens a blank chat in the same local workspace when available.
- `/local` runs in the selected local project. `/worktree` runs in a new Git worktree. `/cloud` runs in the cloud where supported. `/cloud-environment` chooses the chat's cloud environment.
- `/fork` copies a local chat into another local chat or a worktree. `/side` starts a temporary side chat while the main chat continues.

### Manage a conversation

- `/rename` changes the current title. `/pin` toggles the current chat's pin where supported. `/archive` archives the current chat.
- `/compact` compacts this chat's context. `/ide-context` toggles shared IDE context. `/memories` configures whether this chat may use memories or generate them where available.
- `/model` selects the current chat's model. `/reasoning` selects its reasoning effort. `/fast` toggles the Fast service tier only when the catalog offers it.

### Plan, execute and review

- `/plan` toggles multi-step planning. `/persistent` turns on Persistent mode on supported models. `/goal` also turns on Persistent mode on those models. Enter the request after either command.
- When Persistent mode is unavailable, `/goal` starts Goal mode. Work continues toward the objective until completion, a pause or a need for user input. Start with `/plan` when the objective needs discussion first.
- An active goal displays progress above the composer. Use that row to pause, resume, edit the objective or clear it. Follow-up messages can steer ongoing work. Managing the goal uses these controls directly.
- `/approve` approves a single retry after a recent automatic-review denial while automatic review is active.
- `/init` generates an `AGENTS.md` scaffold for the current project. `/review` enters code review for uncommitted changes or a comparison with a base branch.

### Inspect and report

- `/status` shows chat ID, context usage and rate limits. `/mcp` opens MCP status with connected servers.
- `/usage` opens usage and billing settings where available with ChatGPT sign-in. `/feedback` opens a feedback dialog with optional logs.

## Proposed Windows Runvil Assistant behavior

Tauri hosts the TypeScript SPA served by Axum. The SPA keeps the draft, selection and filter local. Typing a prefix filters results; choosing a destination opens its picker, and cancelling restores the draft and focus. Keep draft expansion, a settings change and a turn submission distinct. Typing a skill name or a custom prompt must not execute a tool.

Use typed capabilities from the independent Rust harness over the Axum WebSocket. Derive the list per project, provider, model, account and runtime. Recheck the selection on submission. If support changes while the picker is open, preserve the request and explain which choice changed. Keep provider billing, service tiers and remote targets conditional on real service support. Use Runvil inference, MCP and plugin services. Exclude `runvil-engine` and `runvil-harness` throughout the dependency graph.

Rust resolves the goal mode once at submission and records it with the thread and objective. Distinguish running, paused, awaiting input, completed and cleared. Pause stops scheduling new work after the current safe boundary. Keep completed effects visible. Resume continues from confirmed progress. Editing replaces future instructions; clearing retires the objective and leaves history readable. Restore the same state after reconnect. Keep an outstanding approval separate from a goal pause.

Bind a retry to the actual denial, chat, tool arguments and current policy. Consume it once in Rust. The reference leaves the recency interval unspecified, so use the review service's eligibility decision. Project writes and worktree setup still require appropriate permissions. Preview an existing instructions file before proposing changes to it.

### Acceptance tests

1. Type `/sta`, choose `/status`, then return to a pending draft. Verify the ID and available metrics belong to this thread. Filter for an enabled skill with `/` and `$`, disable it before selection and verify the stale choice leaves the draft editable.
2. Submit the same objective with and without Persistent support. Confirm `/goal` selects the respective modes and `/persistent` is only offered on supported models. Pause a fallback goal, reconnect, edit and resume. The next step sees the revision and previously completed tool calls stay complete.
3. Send a steering message during a running goal, open `/side`, then return. Check that the main turn received the steering message once and the side request stayed separate. Clear the goal while paused and reopen the thread. Its progress row stays dismissed.
4. Trigger an eligible denial and submit `/approve` twice with a disconnect between attempts. Count one retry. Repeat with an expired denial, a different thread and automatic review disabled. Each rejects the retry and preserves the reason.
5. Cancel worktree setup and recover the previous prompt with Up in an empty composer. Deny an `/init` write and verify existing instructions remain intact. Reopen `/review` after a missing base branch and choose a valid branch without losing the project selection.
