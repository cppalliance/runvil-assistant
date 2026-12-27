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

Edit a queued message (227463, 774610, 509236). Remove it for editing
in the composer. Restore the user's other draft, selection and files.
Check cancellation, switching chats and a reply finishing while editing.

## Verified state

README.md lists features, shortcuts and suites. Windows desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider through
runvil-client. Run tools/build-portable.ps1 for an extracted ZIP test.
All 28 passed on the extracted ZIP 983961d, including Close tab (224s).
All 31 desktop scenarios passed with Shell time limits at 382066a.
Queue (HnJW, 227463, nABZ) uses Ctrl+Enter while a reply runs. See
queue and recovery for separate drafts, files, interruption and failure.
Queue is in memory and capped at eight. See target/queue.png.
See queued-text and target/queued-text.png for 700 ms hover, click and
Enter previews (227463) with plain text, preserved selection and Escape.
See queue-menu for Move up/down (227463), focus, order at the provider,
paused queues and exact anchoring at both widths. See target/queue-menu.png.
See queue-grip for pointer and keyboard moves, cancellation during
completion and scrolling (227463, APJO). See target/queue-grip.png.

Image preview has Zoom to fit, presets, arrow and drag panning (uHQz,
56613 and 182679). See zoom and target/zoom.png for focus, resize and
switching. Ctrl+wheel and Ctrl with plus, minus or 0 follow uHQz and zi5V. WebView2 can
scale injected wheel distances. Test focal point and app zoom instead.
See file-viewer, paste, file-options and rich-preview for attachment
snapshots, original text and inert Markdown up to 64 KiB. Ctrl+F (154702)
has independent chat and file queries. See file-find and target/file-find.png.
Activate the editor after file selection before sending shortcuts in desktop tests.
File-only Match case and Whole word (154702 and 279239) preserve literal
punctuation. See find-options and target/find-options.png.
Select a file passage, Add to chat, then attach an optional comment
(996625, 868743). The file-note suite checks selection, cancellation,
oversize retry and what reaches the provider. See target/file-note.png.
Ctrl+Alt+B toggles the right panel when a file is open (465127 N3YE,
Wprm and 182679). See side-panel for preserved scroll, disposal,
keyboard focus and narrow overlay. Ctrl+W and Ctrl+F4 (182679) close
the focused tab even during Find. See target/side-panel.png.
Ctrl+Shift+T reopens available snapshots in reverse order per chat
(yA04, 151612). See reopen for removal, same name and focus.
Model shortcuts Ctrl+Shift+M, Alt+M and /model are covered by
model-keys, recent-models and model-command. See README.
Shell approval always shows the whole script. See shell-command and
shell-output for folded history, scroll fade and copy. See shell-time for
Bashkit e4c3ed6 block_until_ms, 30s cap and validation. target/timeout.png.
SearchAttachment uses plugin-rag 678a09a in lexical mode on one approved
temporary copy, up to 3 × 900 characters. The passages desktop test checks
scope, denial, no hits and provider text against visible results.
See target/passage-approval.png. No model indexing tools or downloads.
See tool-errors for blocked requests, control characters in commands
and paths, correction and the 12-call cap. The plugin review tests
check exact tab, CRLF and multilingual scripts. See files for Grep and Read.
Up to 1 MiB text, share up to 64 KiB directly. On request files share
only metadata until approved. Shell uses private runvil-vfs copies only.
Read, ListDir, Glob and Grep use runvil-plugin-std with exact approval.
Never mount host folders in Shell. Ctrl+Alt+A jumps to an approval.
See target/timeline.png and target/file-search.png. Stop preserves
completed public activity. Never replay approvals, prompts or tools on
reconnect. Server keeps one completed reply per connection recovery.
See recovery and reconnect suites for interruptions and offline edits.
Drafts, registered projects and appearance persist locally. Completed
chats, attachments and quotes stay in memory.

GitHub Actions green through 4c94e97. Check 4f8f751, HEAD (grip)
and open PRs between changes. No PR at last check. Never wait for CI.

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
Re-rank after each delivery. Check keyboard recall with an empty composer
(774610, cK.Y), image copy and practical project context.
Leave GitHub login until late.
