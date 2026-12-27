# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Attach a small source file from the composer so a question can refer to real
code. Show its name and remove action. Send only on explicit submission.
Keep it with its chat. Clear on success or restore after failure. Validate
size, UTF-8, cancellation and thread isolation against the local fixture.
Use a Runvil message for the input. Never send the local path.

## Where to resume

The desktop can send and stop streaming requests, switch drafts, keep
completed exchanges in memory and recover the composer on errors. The
picker lists saved Runvil roles and recent choices as well as manual entry. Completed answers support Markdown,
tables and code with copy and wrapping. Links and images stay inert. Tests use a local HTTP provider via
the actual Runvil client. No live provider calls. See README.md for commands.
Check Actions and PR feedback after each commit. The first hosted runs passed
Rust but WebView2 did not open its debugger on the elevated runner.
Check the basic-user test launcher on the model selector push. Keep full
desktop coverage. The same real window test passes locally.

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

- Resume a conversation and recover drafts after relaunch.
- Improve per-turn activity, copy answers and inspect model usage.
- Run a plugin with permission, inspect grouped activity and shell output.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
