# Runvil Assistant working memory

Read AGENTS.md on resume. Master only, no merge commits. Work only in
this repo. Use Runvil crates for inference and plugins. Never use
runvil-engine or runvil-harness. Record gaps for the owner here.

## Current story

Turn large plain-text pastes into compact attachments. Codex webview
zi5V.KO in 446058 = 5000 JS characters. See composer.pastedTextAttachment
in 509236 and handleShowPastedTextInTextField in 774610. Preserve
ordinary pastes below the threshold. Let the user restore or remove the
text, respecting existing privacy and size limits. Verify S4 together.

## Verified state

See README.md for how to run the app and full features. Desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider fixture
through runvil-client. No live provider calls. Run tools/build-portable.ps1
for an extracted ZIP test. Last verified at 4ba8186.
Incomplete replies stay in context. The visible label has a tooltip and
accessible explanation. Verified one partial reply in the next request and
a one-slot concurrent activity consumer. No current change to tool budgets.
Project searches now distinguish a missing project from an unavailable
path. Tests cover an alias back to the root, a missing subfolder, a file
used as a directory, retry, and removal of the project folder.
The final draft writer error now explains unsaved changes on close.
Verify a permanently blocked replacement and the error kind, cause and
redaction. The composer warns to copy changes. Repair and edit to retry.
A missing profile directory now triggers the same Drafts unavailable
warning as failed open. Typed messages still work. Add new project is
disabled. Temporary Server sessions remain intentional. Verify corrupt
file protection on close and successful writes after reopening a fixed file.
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
Check GitHub Actions and PR replies after each push. No PR at 4ba8186.
Green there and for 0edb135 and 3d2b164 on retry. Old c2e2aa1 through
d13a3af failed the narrow submenu test. Verified fixed from 17f90ec.
Green through 71b91ca. Check 75174a8, d7b9601 and incomplete replies. CI runs desktop tests as a temporary standard user.

## VibeLight

Ran cargo vibelight and reviewed all four outlines at 4ba8186, 50 commits
after 7c15d22. Next due at offset 100 from 7c15d22, then every 50 commits.
S1–3, D1–2, C1–2 and P1–3 addressed. Remaining items:
- S4. Fix the server budget comment and
  test its 7 MiB allowance with all three 64 KiB text budgets and images.
- Reproduce slow opening of storage before changing startup.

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
Re-rank after each delivery. Prioritize the draft warning, reliable recovery
after interrupted chats, larger attachments read on demand and easier
navigation of long threads. Leave GitHub login until late.
