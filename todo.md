# Runvil Assistant working memory

Read AGENTS.md on resume. Master only, no merge commits. Work only in
this repo. Use Runvil crates for inference and plugins. Never use
runvil-engine or runvil-harness. Record gaps for the owner here.

## Testing cadence

Run the AGENTS.md Rust and frontend checks, plus
`npm test --prefix ui -- <suite>` for each gesture. Includes desktop smoke.
Full desktop suite for shared test infrastructure or unclear scope, plus
PRs, nightly, manual and portable ZIP. CI on push runs smoke and Rust
and UI checks. No live provider calls. Use `ui/test/<suite>.test.mjs`.

## Current story

Display a selected project file in a sent prompt as an inline reference
with the full path on hover. Trace b4Sa in 509236. Preserve original
Markdown for copy, history and retries. Do not infer permission to open
or read a host path from text. Skip any unclear action.

## Verified state

README.md lists features, shortcuts and suites. Windows desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider through
runvil-client. Run tools/build-portable.ps1 for an extracted ZIP test.
All 47 desktop scenarios passed on ZIP 24d8748 in 385s. Windows had
locked the release exe so the ZIP used the freshly compiled copy in
target/release/deps/runvil_assistant.exe, staged in target/portable-24d8748.
See profile for invalid overrides. Never fall back to a default directory.
See project-preview (116919, G14k) for 240 ms hover, keyboard focus,
live counts including pinned chats, and wide and narrow alignment.
See project-rename (116919, D3ym, i8cw) for the inline editor, lost
acknowledgements, duplicate names and approval labels.
See project-pin (116919 cP, cR, u84i, Sy5U and BRvE) for ordered
project pins independent of chat pins, P shortcut and nested activity.
See project-unread (116919, lr91, L23R) for Mark all as read. Snapshot
unread rows when opening the menu so a new reply keeps its dot.
See chat-numbers (446058, Bois, jIHc, MV8t, BMwJ, trdK) for Alt+1–9
and 500 ms shortcut labels. Codex now uses Ctrl+numbers for tabs.
See file-mentions (ziuA, JRie, D1Hc, UiGW, I5dx) for @search with
100 ms debounce. Local Glob under listing-only access. Keep model
requests separate. Shared composer-menu also handles /model.
The picker and tool approvals share Project::supports_label. New labels
must be safe to display. Existing folders remain removable on retry.
See project-attachment for /project collisions. Keep all paths for the
permission check. Read reaches the temporary file, content searches
require a narrower path. No SearchAttachment without a searchable file.
Ctrl+Enter queues 8 messages per chat. See queue, queued-text,
queue-menu, queue-grip and queue-edit for ordering and Ctrl+Z. An edit
outlasting a turn pauses on restore. See prompt-history for ArrowUp and
20 prompts per chat (HnJW, 227463, nABZ, 774610, wkMT, hauU).

See escape-stop (HnJW, 774610, LywJ) for stopping the active reply,
500 ms after dismissing controls. Use Stop for a pending approval.
See image-copy (Byei, 842199, 509236) for original PNG and converted
JPEG copies from drafts, messages and the gallery. Mock clipboard writes.
See zoom for image gestures (uHQz, zi5V), file-viewer, paste, file-options,
rich-preview, file-find and find-options for text files. See file-note for
Add to chat (996625, 868743). Ctrl+Alt+B toggles the side panel, Ctrl+W
or Ctrl+F4 closes a focused tab, Ctrl+Shift+T reopens (182679, yA04).
See model-keys, recent-models and model-command for model shortcuts.
See effort-refresh for pending, failed and changed model inspections.
Shell approval shows the whole script. See shell-command, shell-output
and shell-time. Bashkit e4c3ed6 has block_until_ms, 30s cap, timeout
envelope distinct from regular output. See passages for plugin-rag
678a09a lexical retrieval in one approved attachment, 3 × 900 characters.
See tool-errors for blocked requests, control characters, invalid Read,
correction and 12-call cap. Up to 1 MiB text, share up to 64 KiB directly.
On request files share only metadata until approved. Shell uses private
runvil-vfs copies. Read, ListDir, Glob and Grep use plugin-std c3826b4.
Never mount host folders in Shell. Ctrl+Alt+A jumps to an approval.
See target/timeline.png and target/file-search.png. Stop preserves
completed public activity. Never replay approvals, prompts or tools on
reconnect. Server keeps one completed reply per connection recovery.
See recovery and reconnect suites for interruptions and offline edits.
Drafts, registered projects and appearance persist locally. Completed
chats, attachments and quotes stay in memory.

GitHub Actions green through 24d8748. Check HEAD (file mentions).
No PR at last check.
Never wait for CI. Check pushed SHAs and PRs between local changes.

## VibeLight

Ran cargo vibelight at fd16e28 (offset 100 from 7c15d22). Four outlines
complete plus architectural pass and challenge. Next at offset 150.
F, D/G, A/I, C, B/H and E addressed. Reproduce slow storage before
startup changes.

## Runvil gaps for the owner

File mentions use plugin-std Glob c3826b4 with a literal case-sensitive
fragment and a 15,000-byte cap. A structured fuzzy file and directory
search with cancellation would let @ match Codex more closely.

Bashkit e4c3ed6 pack.rs:71 also returns plain trusted text for model
errors. A typed timeout status would remove reliance on the pinned
outer timeout format. Keep Caller::Model and never parse command body text.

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
Re-rank after each delivery. Consider more project context, viewing
multiple files and tool approval details. Leave GitHub login until late.
