# Runvil Assistant working memory

Read AGENTS.md on resume. Master only, no merge commits. Work only in
this repo. Use Runvil crates for inference and plugins. Never use
runvil-engine or runvil-harness. Record gaps for the owner here.

## Testing cadence

For every commit run the AGENTS.md Rust and frontend checks, plus
`npm test --prefix ui -- <suite>` for each changed gesture (see README).
This includes the short real desktop smoke. Use separate desktop suites for
new gestures. See ui/test. The chat-keys suite checks menu P/R,
Ctrl+Alt+P and Ctrl+Shift+U with an active draft selection.
Full `npm test --prefix ui` for test infrastructure or unclear scope.
CI push = smoke + Rust and UI checks. Full on PR, nightly, manual
and portable ZIP. On this machine ~3s smoke, ~7s smoke plus paste,
~55s original desktop tests. No live provider calls.

## Current story

Use Alt+M for recent model configurations. Codex modules 774610 and
j3CJ give up to three recent model/effort choices and number hints.
Verify ordering, keyboard selection and dismissal without changing a
draft. Skip stale effort values after catalog changes.

## Verified state

See README.md for how to run the app and full features. Desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider fixture
through runvil-client. No live provider calls. Run tools/build-portable.ps1
for an extracted ZIP test. All 11 passed after the unread fix and provider
guidance at 8490d29, before bookmarks. Runvil typed errors now distinguish context
limits, credential rejection, quota and other failures. The failures suite
checks a shorter request preserves earlier exchanges and attachments.
See target/limit.png. Ctrl+Shift+M opens the model picker from the
editor. The model-keys suite verifies cancel, switch, selected text,
no catalog lookup and no switching while the current turn runs.
An invalid tool request yields a safe reason and can be corrected.
tool-errors verifies one blocked read, a denial, approval of a corrected
path, and the 12-call limit with no approvals or loop for invalid paths.
Copy as Markdown in the chat menu uses the original message text,
public activity and commands, excluding raw tool output and file bodies.
The markdown suite checks M, clipboard failure and inactive chat copy.
The files suite proves that the first provider request receives only
metadata for On request files. Only approved line 2 reached the provider.
Denied Read and Shell, sticky privacy after removal and large pastes passed.
Grep searches a specific attachment with a read-only Runvil policy.
The files suite checks an approved match, a denied search and reopening
the result. See target/file-search.png. Names colliding with /project
cannot be searched at that path when a project is active.
Text limit 1 MiB, direct sharing up to 64 KiB. See target/large-files.png.
A window keeps one committed reply for reconnect by chat and turn ID.
Recovery preserves offline edits. Three bounded socket retries never
replay prompts, approvals or tool calls. A failed first launch stays manual.
Unread tests include the screen reader description after tool review.
Edit → Paste now uses the Ctrl+V long-text card. The paste test verifies
undo, retry and stale permission results when switching identical drafts.
See README and focused suites for copy, sidebar, unread and paste.
At four messages with 48px left margin, hover, click or drag message
marks. ArrowRight focuses Bookmark turn. Escape returns to the mark.
The dot follows the end of the line as it grows. See target/bookmark.png.
Alt+Up/Down works at narrow widths. See projects and bookmarks tests.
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
Green through f60410d, no PR. Check ea47d53 and HEAD (model picker).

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
Re-rank after each delivery. Prioritize tools, model and
effort controls and practical project context. Leave GitHub login until late.
