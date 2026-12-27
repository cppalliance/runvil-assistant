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

C. In a project chat, an attachment named project sits at /project.
Read must reach only that copy. Do not advertise impossible searches.
Check sole and mixed selections, no project, prompt, offers and tooltip.
Keep ALL attachment paths in the permission check so Grep cannot fall
through from the ambiguous path to disk.

## Verified state

README.md lists features, shortcuts and suites. Windows desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider through
runvil-client. Run tools/build-portable.ps1 for an extracted ZIP test.
All 37 desktop scenarios passed on the extracted ZIP fd16e28 in 276s.
Profile tests prove relative overrides never open default drafts, keep
changes in memory and preserve the absolute profile across relaunch.
Full portable run with the extended launch fixture in progress.
Queue (HnJW, 227463, nABZ) uses Ctrl+Enter while a reply runs. See
queue and recovery for separate drafts, files, interruption and failure.
Queue is in memory and capped at eight. See target/queue.png.
See queued-text and target/queued-text.png for 700 ms hover, click and
Enter previews (227463) with plain text, preserved selection and Escape.
See queue-menu for Move up/down (227463), focus, order at the provider,
paused queues and exact anchoring at both widths. See target/queue-menu.png.
See queue-grip for drag/keyboard moves during completion (227463, APJO).
See queue-edit (774610, 509236) for editing, Ctrl+Z, draft restoration,
attachments and Stop. If editing outlasts the running turn, restoring
the message pauses the queue until Resume. This is a local safety choice.
See prompt-history for ArrowUp from empty, queue before history, latest
20 sent prompts per chat, Down to clear and typing to disengage (wkMT,
hauU, 774610). Prior files and quotes never come back with sent text.

See zoom for pointer, keyboard and fit (uHQz and zi5V). See file-viewer,
paste, file-options, rich-preview, file-find and find-options for text
snapshot previews, Ctrl+F, original text and inert Markdown up to 64 KiB.
Select a passage and Add to chat with an optional comment (996625,
868743). See file-note. Ctrl+Alt+B toggles the side panel, Ctrl+W or
Ctrl+F4 closes the focused tab, Ctrl+Shift+T reopens (182679, yA04).
See side-panel and reopen. Model shortcuts Ctrl+Shift+M, Alt+M and
/model are covered by model-keys, recent-models and model-command.
Shell approval always shows the whole script. See shell-command and
shell-output for folded history, scroll fade and copy. See shell-time for
Bashkit e4c3ed6 block_until_ms, 30s cap, failed 50ms sleep and separate
exit code 1. Compare only the exact timeout envelope for the approved
duration. Printing that text is a successful command. target/timeout.png.
SearchAttachment uses plugin-rag 678a09a in lexical mode on one approved
temporary copy, up to 3 × 900 characters. The passages desktop test checks
scope, denial, no hits and provider text against visible results.
See target/passage-approval.png. No model indexing tools or downloads.
See tool-errors for blocked requests, control characters in commands
and paths, correction and the 12-call cap. Read rejects limit 0 and
unknown arguments before approval. Offset 0 and negative offsets are
valid. See plugin-std c3826b4 read/args.rs. The plugin review tests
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

GitHub Actions green through 921d0d6. Check 3205db7 and HEAD (profile).
No PR at last check.
Never wait for CI. Check pushed SHAs and PRs between local changes.

## VibeLight

Ran cargo vibelight at fd16e28 (offset 100 from 7c15d22). Four outlines
complete plus architectural pass and challenge. Next at offset 150.
F, D/G and A/I addressed. Next
C align /project collision guidance and offers while preserving Read,
B/H validate new project labels using the shared predicate and document
idempotent removal. E drop old effort inspections and clear stale choices
on successful catalog update. Reproduce slow storage before startup changes.

## Runvil gaps for the owner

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
Re-rank after each delivery. Check image copy, stopping from the keyboard
and practical project context. Leave GitHub login until late.
