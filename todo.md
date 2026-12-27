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

Ctrl+F when focused in the file viewer searches the visible document.
Use Find in file, Enter, Shift+Enter, F3, up/down and Escape (154702).
Keep chat and file searches separate. Check narrow overlay, hidden source,
scrolling long lines, switching files, disposal and returning focus.

## Verified state

README.md lists features, shortcuts and suites. Windows desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider through
runvil-client. Run tools/build-portable.ps1 for an extracted ZIP test.
All 23 passed on the extracted ZIP 41f2cd5, including file options (197s).
One 8s smoke readiness timeout in full desktop testing. Five immediate
repeats passed. Test readiness now uses timer polling with safe diagnostics
instead of waiting on paint. Root cause unconfirmed. All 21 passed on rerun.

Click a text attachment to preview the local snapshot. Codex 196114
opens attachments in the side panel. The file-viewer suite checks literal
text, Escape, disposal, same draft and narrow layout. See target/text-viewer.png.
File viewer options offers Word wrap and Copy file contents (417083).
The file-options suite checks keyboard, Escape, clipboard failure, retry,
and unmodified CRLF at 390px. See target/file-options.png.
Click a Pasted text preview in the draft or sent message to inspect the
full snapshot. Show in text field only appears on drafts (196114).
Rich preview defaults on per chat (sfub, iM7l, Rixd) for md, mdx, markdown,
mdown and mkd up to 64 KiB. See rich-preview and target/rich-preview.png
for inert HTML, switching to source, original CRLF copy and other chats.
Ctrl+Shift+M opens Select model. Alt+M recalls confirmed model/effort
pairs in this window with three numbered choices. See target/recent-models.png.
The recent-models and model-keys tests cover draft selection, dismissal,
keyboard, mouse, repeat uses, stale levels and blocking during live turns.
Codex j3CJ retains 30 configurations. Skip unsupported service tiers.
The model-command suite checks /model and the filtered submenu in Codex
774610, including commands inside a draft. Escape retains literal text.
Search includes previously loaded provider models. See target/model-command.png.

Copy command takes all lines even in folded history. See shell-command
for approval, expand, keyboard and resize at 390px. Codex 509236 LnGo.
Shell output starts at the end, with the reference 2rem scroll fade.
See target/shell-tail.png. The shell-output suite checks Home, End,
reopen, copy, Ctrl+F, short results and Read starting at the first line.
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

GitHub Actions green through 3dd45c6. Check HEAD (Markdown) and open
PRs between changes. No PR at last check. Never wait for CI.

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
Re-rank after each delivery. Next check text selection in the file viewer,
side panel toggle and practical project context. Leave GitHub login until late.
