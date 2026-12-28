# Schedule a daily change brief

Ask for a weekday summary of yesterday's checkout changes across two projects. Review each run separately in Scheduled. For a deployment already under discussion, ask for checks every few minutes in that same chat until the deployment succeeds or needs help.

Source: [Scheduled tasks](https://developers.openai.com/codex/automations).

## Documented behavior

### Create, test and review

- Ask ChatGPT or Codex in chat to create or update a task. Describe the work, cadence and destination. The assistant can draft the prompt and choose the destination. Skills can create or update tasks too. Use plugins for actions and context, and select a skill explicitly when automatic selection is unreliable. Desktop prompts accept `$skill-name`.
- A standalone task starts a fresh chat per run from the saved prompt. One task can target multiple projects. A task scheduled inside a chat reuses its context for follow-ups, periodic snapshots, ongoing research or repeated reviews. Describe what to check each time, what deserves reporting and when to stop or ask. In-chat schedules support minute intervals and daily or weekly check-ins at a chosen time.
- Use custom controls for other cadences. Advanced schedules accept RFC 5545 recurrence rules. For example, `RRULE:FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=9;BYMINUTE=0` means the first day of each month at 09:00.
- Try the prompt manually in a regular chat first. Check scope, model, reasoning effort, tool selection and whether the output is easy to review. Inspect early runs and adjust instructions or timing. Scheduled in the sidebar lists active, paused and completed tasks and recent runs. Findings appear there with an unread indicator when attention is needed.
- Keep model and effort defaults or select them explicitly. Replace retired selections. The page records the October 14, 2026 noon PDT retirement of GPT-5.5 for Codex with ChatGPT sign-in, suggesting GPT-6.2 Sol where available. API and API-key sessions are separate.

### Desktop execution and permissions

Keep the computer on, desktop app running and selected project on disk. Git tasks run in the background either directly in the checkout, where they can change unfinished work, or in a dedicated new worktree. Other projects run in place. Frequent isolated runs accumulate worktrees. Archive unneeded runs and pin only those whose worktrees should remain.

Unattended runs inherit the default sandbox. Read-only blocks modifications, network and computer app access. Workspace write permits in-scope changes but blocks outside writes, network and computer app access by default. Rules can selectively authorize commands outside the sandbox. Full access can let background work change files, run commands and use the network without asking. Prefer the narrowest sufficient scope.

Administrators can constrain modes through `requirements.toml`. Scheduled work uses `approval_policy = "never"` when permitted, falling back to the selected mode's approval behavior when administrators prohibit that setting. Suppressing approval prompts leaves sandbox restrictions in force.

### Other platforms

Web tasks depend on workspace enablement. Create them in chat and manage them in Scheduled. Use uploaded files, accessible projects, connected services, tools, skills and plugins. Put persistent instructions in the prompt or skill. Local folders and worktrees stay on the desktop. CLI and IDE can prepare and test the work; management belongs to desktop and web. Shared Team Tasks use a cloud service account and administrator-configured connections.

Eligible web and mobile users can ask for event triggers. Managed workspaces control this through Allow event-triggered scheduled tasks. Describe the event separately from the saved instructions. Multiple event triggers can share a task, but time and event triggers are mutually exclusive. Authorize each app first.

- Gmail: incoming messages, optionally restricted by sender or subject.
- Slack: add @ChatGPT to each selected channel. Filter new messages by author and choose whether to include thread replies. Reactions, edits, deletions and direct messages fall outside this trigger.
- GitHub: authorize the repository. Filter pull request activity by request, author, title or label. Choose reviews, comments, commit updates or merges only.

Matching events close together may share a run. Inspect pending events in Scheduled or choose Run now to process them. These triggers belong to web and mobile, separate from desktop, CLI and IDE scheduling.

### Translate the examples into testable prompts

- Review one day of session records for repeated skill failures. Change only personal skills with evidence of a useful improvement and report any edits.
- Summarize the latest 24 hours under the requested directory on the remote default branch. Group by workstream and owner, link pull requests inline and omit commit hashes. Use pull request descriptions or reviews to explain intent.
- For a personal bug-fix skill, identify the author from Git or ask once. Trace one reproducible failure to their recent edits in the current directory, make a minimal fix, verify with the narrowest relevant check and explain the link. Report when evidence or verification is missing. The example skill looks back a week while its scheduled request selects the last day, so state both limits explicitly.

## Proposed Windows Runvil Assistant behavior

Tauri hosts the scheduler for the lifetime of the Windows app. The TypeScript SPA submits one reviewed definition over the loopback Axum WebSocket, whether drafted in chat, by a skill or in Scheduled. Show destination, projects, checkout choice, next occurrence with time zone, model, effort and effective permissions before activation. Keep desktop scheduling time-based.

The independent Rust harness validates and saves the definition, resolves Runvil model capabilities and checks current policy before each plugin call. Use Runvil services without direct or transitive engine or harness crate dependencies. Reject an invalid recurrence without replacing the active definition. Keep explicit unavailable models blocked for replacement. Re-evaluate defaults at run time.

Identify each occurrence by task and scheduled instant, recording separate outcomes for each project. Persist the target thread and checkout before dispatch. A reconnect reloads the same run. After downtime mark missed occurrences and wait for the next scheduled time rather than replaying writes. When a prior run is still active, record the skipped overlap. Pause prevents new starts. Stop targets current work and preserves completed effects. Archive releases only eligible worktrees after checking for retained changes.

## Acceptance tests

1. Preview the monthly rule across a month boundary. Save, edit it to an invalid date expression and restart. The original schedule still fires once. Pause through another occurrence and resume without replay.
2. Run against two projects with one drive disconnected. Show one report and one unavailable target. Reconnect the drive and retry only the failed target. A failed worktree setup must leave the main checkout untouched.
3. In read-only mode request a write. Record the denial. With administrator-required approval, reconnect during the wait and resolve the same request once. A retired explicit model blocks before any tool runs. Changing to an available model permits a fresh run.
4. Run twice standalone and twice inside a deployment chat. Verify distinct standalone transcripts, shared deployment context and a completed schedule at the stop condition. Pin one isolated run and archive another with pending edits. Preserve both checkouts until the edits are safe.
