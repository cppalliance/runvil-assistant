# Recover a stuck chat without repeating work

I started a task in the wrong worktree and the chat looks stuck. I need to know whether a command ran, recover the prompt and choose the right project before trying again.

Source: [Troubleshooting](https://developers.openai.com/codex/reference/troubleshooting), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/reference/troubleshooting).

## Reference: what to check first

- Stalled chat: check for a pending approval. Open the terminal and try `git status`. For a fresh attempt, start a new chat with a smaller request.
- Wrong Local, Worktree or Cloud target: cancel the run, then press Up in the empty composer to restore the prompt. Up also recovers a lost prompt after cancelling worktree creation.
- Stalled terminal: close the panel, reopen with Ctrl+backtick and run `pwd` or `git status`. Check directory and branch when behavior differs. If still stuck, let active chats finish before restarting the app.
- Broken code glyphs: change Code font in Settings. Review, terminal and other code surfaces share it.

### Locate a change, project or chat

- In a Git repository, review reflects repository state, including other people's edits. Compare staged with unstaged changes or compare the branch with main. Choose Last turn to isolate the latest Codex turn.
- Hover a project name, open the three-dot menu and choose Remove. Restore it with Add new project beside Chats or Cmd+O on macOS. [Commands](commands.md) lists Ctrl+O on Windows where local folders are available.
- Project state filters can hide chats. Open the filter beside Chats and choose Chronological. Then check Settings > Archived chats. Unarchive returns a chat to its original sidebar location.

### Check project setup

- A worktree starts in a different directory with Git-tracked files by default. Run project setup through a local environment, copy necessary ignored setup files using `.worktreeinclude`, or check out the changes in the regular project.
- If a shared environment is missing, open the project root containing `.codex`. In a monorepo, the correct folder may be a nested project.
- Frequent scheduled runs accumulate worktrees. Archive runs that can be retired and pin the ones whose worktrees should stay.
- A macOS prompt mentioning Apple Music may arise from reading the home directory. Music, Downloads and Desktop can require extra OS consent.

### Distinguish history from execution access

- Missing Work conversation on another device: use the same ChatGPT account and workspace and check ChatGPT history. Codex keeps a separate history. Have the owner check Work Cloud and Allow local computer access. A cloud policy with `enforce_residency` blocks local access.
- Existing tasks retain their original setup. For a task created before local access was enabled, start a new cloud task from the desktop app.
- For synced work that needs local files, open the desktop app on the machine holding them, sign into the same workspace and keep it online and connected. A turn started offline may already be running in a cloud container with only cloud resources.
- If disabling Local computer access with Work Cloud stopped a turn, users who still have Work access can send a new message in that conversation. The new turn runs with cloud resources only.

### Resolve missing approvals and policy conflicts

- Look for Approve for me under the composer's permissions control. Update the desktop app and check the actual chat. Local and cloud choices can differ.
- For local execution inspect the effective configuration for `features.guardian_approval = false`, then the permission profile, approval policy and reviewer. Check configuration precedence. Managed cloud settings come from the cloud runtime.
- Ask the administrator to verify allowed permission profiles, sandbox modes, approval policies and reviewers. Organization and device restrictions take precedence over local choices. For unresolved cases include app version, OS, execution environment and whether the option was missing or disabled.
- Missing automated policy updates: use the policy API for Global and the Agent Security UI for Local or Codex Cloud. Existing Global API workflows continue after migration. Test scripts and Terraform integrations and compare assignments and ordering.
- Blocked network action: compare policy priority before specificity. A higher-priority policy beats a more specific lower one. Within one policy, OS-specific environment overrides beat all-OS environment overrides, which beat Global. Consult [managed configuration](https://learn.chatgpt.com/codex/enterprise/managed-configuration) for field-specific merges and separate local execution rules.
- Cloud runtime limitations include managed HTTP and SOCKS listener ports and proxy listeners outside loopback. Socket rules depend on execution path. Compare effective policies and test one intended allow and one intended block while keeping the global baseline intact.

### Compare versions and report an issue

- CLI and desktop releases can bundle different versions. Run the installed `codex` executable with the long version option (two hyphens followed by `version`). On macOS compare the same option on the retained `Codex.app/Contents/Resources/codex` executable under Applications.
- Type `/` and select `/feedback`. From an existing chat, choose whether to include that session. Logs are optional. After submission retain the session ID for support. Search [existing issues](https://github.com/openai/codex/issues) before [opening an issue](https://github.com/openai/codex/issues/new/choose).
- macOS app logs use `~/Library/Logs/com.openai.codex/YYYY/MM/DD`. Active transcripts use `$CODEX_HOME/sessions` and archives use `$CODEX_HOME/archived_sessions`. The default home is `~/.codex`. Review material for sensitive information before sharing.

## Proposed Windows Runvil Assistant behavior

Tauri hosts the window. Axum serves the TypeScript SPA and reconnects it to the independent Rust harness over WebSocket. Use Runvil inference and plugin services, excluding `runvil-engine` and `runvil-harness` even indirectly. The reference's product-specific account, configuration and log locations describe Codex. For Assistant, report actual Windows build, provider capabilities, target, approved project root, applicable policy and service outcomes.

Let users distinguish waiting for approval, disconnected, running, stopping and finished from real events. Restore by thread, turn and item ID. Keep the previous prompt available through setup and cancellation. Show confirmed effects and outstanding operations before retry. A terminal probe checks the shell; the harness determines whether a turn finished. A restored draft awaits explicit submission.

### Acceptance tests

1. Drop the connection during an approval, reconnect and decline. Expect the same request once and a recorded denial. Repeat after a tool has written a file but before the result arrives. Restore its outcome without a second write.
2. Cancel setup and then separately cancel after a first edit. Recover the original prompt with Up in both cases. Preserve any existing draft and confirmed edits. Switch target and verify only Send starts another turn.
3. Stage a change, leave another unstaged and make a third change through a turn. Verify each review filter and Last turn. Hide a chat with a project filter, restore it with Chronological, then archive and unarchive it. Removing and re-adding the project preserves files.
4. Open the wrong monorepo root, then the correct one. Confirm setup becomes available only for the correct project. Fail setup in a fresh worktree, correct the missing dependency and rerun setup there. Check `pwd` and `git status` against the intended root and branch.
5. Simulate local access revocation during a remote turn. Verify the stopped state and the next turn's effective target before submission. Test a higher-priority block against a specific allow and a permitted control action. Keep the policy unchanged.
6. Decline log and transcript sharing, then simulate a feedback upload failure. Preserve the report and consent choices. Retry once, verify the payload excludes private attachments and display the returned support ID only on confirmation.
