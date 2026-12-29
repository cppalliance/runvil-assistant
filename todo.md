# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), applicable language rulebooks, [AGENTS.md](AGENTS.md) and this file. Scheduled refresh is every 30 minutes. Leave CONTINUITY.md unchanged unless requested. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and syncs. Canonical upstream master pushes are authorized. No topical branches or merge commits; other repositories read-only.

**Keep going after verified checkpoints.** Commit tested units promptly; track CI in the background. Test serialized hidden WebViews locally, never wait for a runner. Use normal local execution outside the tool sandbox with ASSISTANT_TEST_HIDDEN=1, not Windows administrator. Main authors no implementation/tests. Preserve in-flight changes when syncing worktrees.

## Delivery checkpoint: View/Help actions in the command palette

Find existing zoom in/out/reset, fullscreen, sidebar, theme and Keyboard Shortcuts actions through Ctrl+Shift+P. Reuse existing callbacks and native availability. Preserve palette title-only search, omission of unavailable entries and selection/close revalidation. Reset remains available during unknown zoom state. One keyboardHelp opener serves palette, Help and Ctrl+/. No new dispatcher, subscriptions, bindings, persistence or app.ts growth.

- shortcut_help_caller: worktree 2 production and units frozen (shortcuts.ts, menus.ts and their unit tests); reviewing native prerequisites and available for evidence-driven corrections.
- palette_caller: worktree 3 owns new palette-view-help.test.mjs. Two source files copied from worker 2. Exclusive hidden native slot for new palette cases plus command-palette, keyboard-help and smoke. Wait for confirmed native readiness; preserve exact draft/approval identity, held-key behavior and placement.
- vibe_protocol: worktree 1 starts the next bounded harness correction under existing cleanup authorization: explicit Plugins None with clean history must preserve provider-default thinking and permit text-only models. Owns assistant-chat catalog.rs, conversation.rs, tool_options_tests.rs and directly owning Rust tests. Use pinned chat_has_tools on full retained history; keep enabled/default selection and prior tool exchanges tool-compatible. No public signatures/dependencies/provider branches. Actual admission and two actual-model checks remain required before commit.

Palette source passed independent review, integrated Rust fmt/Clippy/workspace tests/build, final UI checks and 104 units. Nine distinct hidden native scenarios passed: new zoom/fullscreen/help cases, existing palette cases, keyboard help and smoke. Native diagnosis exposed the palette resetting selection before a modal handoff; its owner now restores the unchanged opening field before callbacks and consumes that snapshot once. Sidebar/theme tests wait for deferred action results. Final source passed the six affected native cases. Screenshots at native 200% and narrow width were inspected. Main integrates and delivers this tested UI unit, then syncs while preserving uncommitted harness work.

## Last delivered state

Searchable Keyboard Shortcuts is committed/pushed. It filters the existing HTML inventory by case-insensitive action/key substrings, resets on open and preserves focus/draft selection. Full Rust checks/build, 100 units and seven distinct hidden native scenarios passed. Tests exposed pointer Done resetting selection; the help owner now restores the same unchanged field without taking focus and releases its snapshot once. Zoom fixture waits for confirmed initial scale. Dark native 200% and light narrow captures were inspected. Synthetic composition guards were tested; no actual OS IME claim. CI remains tracked in the background.

Plugins browser and text reuse are committed/pushed with passing CI. Browser uses existing bounded PluginSet catalog inspection and the composer selection owner; no remote discovery on open. Text reuse creates an independent unsent draft from exact original text without history, attachments or grants. Earlier menus/Edit/fullscreen/zoom, Files two-pane resizing/full view/tabs/search, Activity, Settings and generic consent are verified. No installer release was created. Handwritten app.ts is at its size bound.

## Review and next work

The required VibeLight review and Cleanup Plan were returned in chat: all seven frozen outlines complete, both local passes, main cross-target comparison and one fresh challenge. Twelve verified findings: four behavior corrections and eight contract/documentation/decoder-coverage corrections. No ownership move earned its cost; artifacts stay local. Do not regenerate that snapshot merely because of a refresh.

After the palette unit, finish tool-free compatibility using existing tests and services. Rust None means All installed; explicit UI None is Some(vec![]). Extend existing model-tools native fixture after the current native slot frees; do not prove admission solely through a helper that bypasses ModelSettings::open. Existing live.mjs with the README selector and --select uses disposable profiles for real Allow/Deny checks without changing global defaults. Keep the harness unit uncommitted if required model verification is blocked; continue independent UI work.

Keyboard help and palette form the current two visible outcomes before the next harness unit. Other verified bounded candidates are UUID alias deletion guard, recovered terminal timing and MCP setup ordering; do not turn these into an architecture rewrite. Project Review, Skills, Terminal cancellation/trusted-helper and journal compaction gaps remain in [runvil-gaps.md](runvil-gaps.md); no Assistant scaffolding to compensate.

Never runvil-engine/runvil-harness even transitively; runvil-engine-types allowed, runvil-harness-journal prohibited. One runvil-journal per chat. Plugins own behavior/policy/enforcement/resources; Host stays generic. Allow once, Deny and memory-only Disable approvals until restart remain; no permission persistence. Codex is guidance with independent implementation; ignore design/reserve.
