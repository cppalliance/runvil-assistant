# Runvil Assistant working memory

Read AGENTS.md on resume. Master only, no merge commits. Work only in
this repo. Use Runvil crates for inference and plugins. Never use
runvil-engine or runvil-harness. Record gaps for the owner here.

## Testing cadence

For every commit run the AGENTS.md Rust and frontend checks, plus
`npm test --prefix ui -- <suite>` for each changed gesture (see README).
This includes the short real desktop smoke. Current suites: code, files, paste, sidebar, unread,
reconnect, recovery, projects, window, smoke. Add focused files instead of growing smoke.
Full `npm test --prefix ui` for test infrastructure or unclear scope.
CI push = smoke + Rust and UI checks. Full on PR, nightly, manual
and portable ZIP. On this machine ~3s smoke, ~7s smoke plus paste,
~55s original desktop tests. No live provider calls.

## Current story

When a long request exceeds a model's context window, explain what
the user can do without losing the prompt, attachments or prior turns.
Inspect Codex wording and Runvil's typed failures. Exercise recovery
in the desktop with the provider fixture. Never expose provider bodies.

## Verified state

See README.md for how to run the app and full features. Desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider fixture
through runvil-client. No live provider calls. Run tools/build-portable.ps1
for an extracted ZIP test. Latest fully verified ZIP was at 8e1502a.
Packaging 7613c40 exposed a regression in unread accessibility after the
reply recovery change. The dot stayed but cleanup erased aria-description.
Only a waiting approval now clears its description. Repackage after testing
the provider guidance.
The files suite proves that the first provider request receives only
metadata for On request files. Only approved line 2 reached the provider.
Denied Read and Shell, sticky privacy after removal and large pastes passed.
Text limit 1 MiB, direct sharing up to 64 KiB. See target/large-files.png.
The Hello handshake recovers one last committed reply by thread and
turn ID. Restores only the matching data, preserves edits made offline.
The recovery suite drops a final answer and verifies partial reply history
and that a retyped identical draft is kept. Delete clears saved replies.
Socket owner retries a broken authenticated connection three times with
jitter, then offers manual recovery. Failed initial launches stay manual.
Reconnect suite drops a live tool review, verifies no replay, previous history,
manual retry and draft safety. Window and projects passed after scoping
the shared approval tooltip check to its chat button.
Edit → Paste now uses the Ctrl+V long-text card. The paste test verifies
undo, retry and stale permission results when switching identical drafts.
See README and focused suites for copy, sidebar, unread and paste.
After four messages with 48px left margin, hover, click or drag user
message marks. Alt+Up/Down works in narrow windows too. Test in projects.
Stop now retains completed public results queued before cancellation.
Exercise with two Shell requests. Allow the first, stop at the second,
then expand Stopped → Ran a command → Shell to see the first result.
The Rust test injects the queued events. No approval is replayed.
Ctrl+Alt+A jumps to a review card from another chat. Sidebar tooltips
identify the requested action. Ctrl+F searches visible messages including
streamed replies. Scroll to bottom resumes following.
See target/timeline.png for public updates between dimmed tool groups.
Thinking sweeps for a second every three seconds after 600 ms. Follow
thinkingShimmer.default and BWlx. The thread header's 28px fade clears
at scroll top and under forced colors. Find keeps matches clear of it.
Project folders group five chats with ten more per click. Pinned chats keep
project access. Shell receives private runvil-vfs copies of attached text
only. Read, ListDir, Glob and Grep use the Runvil standard plugin with
approval of the exact operation and scope. No host mounts in Shell.
See target/grep.png and target/project-read.png. Use real public events
for all controls and activity. Attachments, quoted passages and completed
exchanges stay in memory. First message drafts, theme, sidebar sections
and registered projects persist locally.
Never wait for GHA. Track exact SHAs while continuing development.
Green through 7613c40, no PR. Check HEAD (unread description).

## VibeLight

Ran cargo vibelight and reviewed all four outlines at 4ba8186, 50 commits
after 7c15d22. Next due at offset 100 from 7c15d22, then every 50 commits.
S1–4, D1–2, C1–2 and P1–3 addressed. Reproduce slow opening of storage
before changing startup.

## Runvil gaps for the owner

runvil-plugin-std dispatch in pack.rs maps Caller::Model errors to ordinary
trusted text. After reading bytes errors may be indistinguishable from file
text. A typed outcome alongside the message would allow reliable marking
of these failures. Never classify arbitrary file text by its wording.
Compact chat is blocked. In c239685 runvil-lua exports context admission
but plan_compaction_with_budget is crate-private. Need a public Runvil
compactor for message history usable independently of engine and harness.
The replay journal in runvil-journal depends on runvil, which depends on
runvil-engine. Wait for an independent crate. Do not duplicate Runvil run
recording. Assistant-specific drafts and appearance state belong here.

## Reference and priorities

Use the real Codex screenshot in Temp named
codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png. At 1121 × 758
CSS pixels, sidebar 250 px, header 34 px, conversation 708 px wide,
composer 14 px from bottom. Compare both 1121 and 390 wide. Either
installed Codex bundle works. Check exact icons and fonts. Runvil branding.
Re-rank after each delivery. Improve recovery
after provider failures, context management and easier
navigation of long threads. Leave GitHub login until late.
