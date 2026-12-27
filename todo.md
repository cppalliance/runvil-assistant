# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Select a configured Runvil model by name without typing the slug. Use the
saved role choices from KeyStore::roles() and the last choices in this
session. Keep manual entry for other configured models. Exercise selection,
cancellation, missing settings, keyboard use and switching chats. Never send
credentials to the renderer.

## Where to resume

The desktop can send and stop streaming requests, switch drafts, keep
completed exchanges in memory and recover the composer on errors. The
model field takes a Runvil selector. Completed answers support Markdown,
tables and code with copy and wrapping. Links and images stay inert. Tests use a local HTTP provider via
the actual Runvil client. No live provider calls. See README.md for commands.
Check Actions and PR feedback after each commit. First two hosted runs passed
Rust checks but could not find the WebView2 port file. The runner has a
runtime. Follow up on the direct port connection in the chat commit.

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
- Attach relevant workspace context.
- Run a plugin with permission, inspect grouped activity and shell output.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
