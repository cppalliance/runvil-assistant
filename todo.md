# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Return to a draft after closing the app. Preserve the selected chat, text
and model using the Assistant's own UI state. Store only explicit draft
text and model metadata, never file contents, credentials or hidden model
state. Avoid replaying any work on startup. Isolate the desktop test's data
directory and cover closing, relaunch, deletion and malformed state.

## Where to resume

The desktop can send and stop streaming requests, switch drafts, keep
completed exchanges in memory and recover the composer on errors. The
picker lists saved Runvil roles and recent choices as well as manual entry.
The composer accepts one explicit UTF-8 file up to 64 KB. Completed
answers support Markdown, tables and code with copy and wrapping. Links
and images stay inert. Tests use a local HTTP provider via the Runvil
client. No live provider calls. Shell is the actual linked Runvil Bashkit
plugin, with runvil-plugin and the standalone harness-plugin-loader library.
No engine or orchestration runner. Each approved call can use the turn's
private runvil-vfs memory files. No host mounts. Expanding Worked for, Ran
a command, then Shell shows the output. Each decision is scoped to both
turn and step. See README.md for commands.
Check Actions and PR feedback after each commit. The first hosted runs passed
Rust but WebView2 did not open its debugger on the elevated runner.
The first basic-user launcher failed before starting the test. The corrected
runas invocation passed locally. Follow the shell plugin push on Actions.
Keep full desktop coverage.

VibeLight reviewed both outlines at 7c15d22. Next run at 50 commits after
7c15d22 (commit 51), then every 50. The wire protocol now generates TS
declarations and a test checks drift.

## Runvil gaps for the owner

The replay journal in runvil-journal depends on runvil, which depends on
runvil-engine. Leave journal integration pending until it can be used
independently. Assistant-specific draft and sidebar state belong in this
repo. Do not duplicate Runvil run recording.

## Reference

Either installed Codex bundle is suitable. In app/resources/webview.asar
look up sidebarElectron.newThread, home.hero.workModeWhatShouldWeWorkOn
and --font-sans-default. See copyButton.copyCode and codeSnippet.wrap.enable
for the code block toolbar. Current vector controls still need exact comparison.
For activity, start with localConversation.workedFor and
localConversation.agentActivity.summary.commands.counted. Confirm gestures
and transitions in the running app.

## Candidates

- Resume a full conversation and recover after a broken socket.
- Copy answers, explain model usage and make pending approvals easy to find.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
