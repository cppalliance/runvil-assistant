# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Read a formatted answer. Code fences preserve indentation, support wrapping
and copy exactly. Markdown must not let an answer run scripts, fetch remote
resources or navigate the window. Use the desktop fixture with mixed code
and prose, hostile markup, long lines and narrow windows.

## Where to resume

The desktop can send and stop streaming requests, switch drafts, keep
completed exchanges in memory and recover the composer on errors. The
model field takes a Runvil selector. Tests use a local HTTP provider via
the actual Runvil client. No live provider calls. See README.md for commands.
Check Actions and PR feedback after each commit. First two hosted runs passed
Rust checks but could not find the WebView2 port file. The runner has a
runtime. Follow up on the direct port connection in the chat commit.

VibeLight reviewed both outlines at 7c15d22. Next run at 50 commits after
7c15d22 (commit 51), then every 50. The wire protocol now generates TS
declarations and a test checks drift.

## Reference

Either installed Codex bundle is suitable. In app/resources/webview.asar
look up sidebarElectron.newThread, home.hero.workModeWhatShouldWeWorkOn
and --font-sans-default. See copyButton.copyCode and codeSnippet.wrap.enable
for the code block toolbar. Current vector controls still need exact comparison.
For activity, start with localConversation.workedFor and
localConversation.agentActivity.summary.commands.counted. Confirm gestures
and transitions in the running app.

## Candidates

- Resume a conversation and recover drafts after relaunch.
- Select models and attach relevant workspace context.
- Run a plugin with permission, inspect grouped activity and shell output.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
