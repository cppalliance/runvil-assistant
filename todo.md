# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Send a first request through a configured Runvil model from the focused
composer. See the real response as it arrives. Stop safely. Preserve the
request on errors. If the store is empty, make the missing model clear and
let the user recover. Exercise the path with a local test provider only.

## Where to resume

The Windows desktop launches and switches in-memory drafts. Shutdown waits
for upgraded handlers and distinguishes startup errors. Local Rust checks
and the real WebView2 test passed. See README.md for commands. The first CI
run failed to reach WebView2. Verify the runner runtime setup on the next push.
Check Actions and PR feedback after each commit.

VibeLight reviewed both outlines at 7c15d22. Next run at 50 commits after
7c15d22 (commit 51), then every 50. The first exchange uses a literal
readiness token. Generate the TypeScript protocol from Rust as part of chat.

Start with runvil-client Model::infer and runvil-keys KeyStore::open_default
in the runvil-core repository under crates-client. Inspect the corresponding
APIs before integrating. The local checkout is read-only. Use a pinned Git
dependency so Actions can fetch it too.

## Reference

Either installed Codex bundle is suitable. In app/resources/webview.asar
look up sidebarElectron.newThread, home.hero.workModeWhatShouldWeWorkOn
and --font-sans-default. Current vector controls still need exact comparison.
For activity, start with localConversation.workedFor and
localConversation.agentActivity.summary.commands.counted. Confirm gestures
and transitions in the running app.

## Candidates

- Resume a conversation and recover drafts after relaunch.
- Select models and attach relevant workspace context.
- Run a plugin with permission, inspect grouped activity and shell output.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
