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

Find relevant passages in a large attached text file without sending it
whole. Evaluate the pinned Runvil plugin-rag lexical query, exact file and
query approval, no write tools offered, no network or embedding assets.
Use the Codex search activity as reference. Keep existing Grep available.
If the plugin cannot run independently, record the specific gap below.

## Verified state

README.md lists features, shortcuts and suites. Windows desktop tests
redirect RUNVIL_ASSISTANT_DATA_DIR and use a local provider through
runvil-client. Run tools/build-portable.ps1 for an extracted ZIP test.
All 18 passed on the extracted ZIP a6979f5, including /model (174s).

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
See tool-errors for blocked requests, correction after denial and the
12-call cap. See files for approved Grep and Read on attachments.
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

GitHub Actions green through a6979f5. Check b21d3c2 and HEAD (command folding) and open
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
Re-rank after each delivery. Prioritize tools, model and
effort controls and practical project context. Leave GitHub login until late.
