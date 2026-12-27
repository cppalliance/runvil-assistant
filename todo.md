# Runvil Assistant working memory

Read AGENTS.md on resume. Master only, no merge commits. Work only in
this repo. Use Runvil crates for inference and plugins. Never use
runvil-engine or runvil-harness. Record gaps for the owner here.

## Testing cadence

For every commit run the AGENTS.md Rust and frontend checks, plus
`npm test --prefix ui -- <suite>` for each changed gesture (see README).
This includes the short real desktop smoke. Current suites: paste, sidebar, unread,
projects, window, smoke. Add focused files instead of growing smoke.
Full `npm test --prefix ui` for test infrastructure or unclear scope.
CI push = smoke + Rust and UI checks. Full on PR, nightly, manual
and portable ZIP. On this machine ~3s smoke, ~7s smoke plus paste,
~55s original desktop tests. No live provider calls.

## Current story

Copy the last assistant code block without scrolling. Reference
copyLastCodeBlock command in 182679, 139684. Ctrl+Shift+; and a
"Copied code block to clipboard" confirmation. Check active thread,
switches, failed clipboard write and selection preservation.
Confirm whether this applies on the Codex surface before building.

## Verified state

See README.md for how to run the app and full features. Desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider fixture
through runvil-client. No live provider calls. Run tools/build-portable.ps1
for an extracted ZIP test. All four suites passed at 8e1502a.
An 8px blue dot marks unread replies on a row or collapsed heading.
Chat menu U toggles Mark as read / Mark as unread in memory. Opening
a chat or sending a prompt clears the dot. See 509236 VZGP, IYiP, EYq1.
Collapse Recents, Pinned or a folder while work runs to see Working or
Needs approval at the right edge. Test sidebar covers moving a chat,
Ctrl+Alt+A, reducing motion, clearing on Stop. See target/collapsed.png
and Codex 116919 SEkh, T1zB.
Pastes from 5000 JS characters become removable text cards. Verify Show
in text field over a selection, fallback at 64 KiB, and exact provider
payload. See target/paste.png. Bundle 509236 qzeD and 774610.
Incomplete replies carry into the next message once. The draft writer
reports unavailable storage. Missing subpaths and missing project folders
give different recovery advice.
Drag across user message marks to jump instantly. Pointer capture
allows drifting to the side. The desktop test releases outside the column
and checks that the initial marker doesn't take over. Reference ZkIU.
Alt+Up/Down moves through messages with the composer selection intact
even in a 390px window. Local webview.asar mb4B (774610) and rr (234070)
use a 24px tolerance around scroll padding. Up within a long response
first returns to the question, then the previous one.
Open a thread with four sent messages and at least 48px in the left
margin for the User messages markers. Hover or focus to preview, click or
press Enter to jump. The desktop test verifies alignment, reduced motion,
resizing and chat switches. See target/messages.png. Codex reference
234070, 949519, 142398 (ZkIU, FqDG), CSS 1cdcfcd7afa4.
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
Green through 0fca4c5, no PR. Check HEAD (unread indicators) after push.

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
after interrupted chats, larger attachments read on demand and easier
navigation of long threads. Leave GitHub login until late.
