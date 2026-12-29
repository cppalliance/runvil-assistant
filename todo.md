# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), applicable language rulebooks, [AGENTS.md](AGENTS.md) and this file. Scheduled refresh is every 30 minutes. Leave CONTINUITY.md unchanged unless requested. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and syncs. Canonical upstream master pushes are authorized. No topical branches or merge commits; other repositories read-only.

**PAUSED by the user. Do not resume work or launch workers until the user explicitly resumes.** The scheduled context refresh is paused. Preserve the state below; no new implementation was started after the pause.

When resumed, commit tested units promptly and track CI in the background. Test serialized hidden WebViews locally, never wait for a runner. Use normal local execution outside the tool sandbox with ASSISTANT_TEST_HIDDEN=1, not Windows administrator. Main authors no implementation/tests. Preserve in-flight changes when syncing.

## Paused: next substantial UI outcomes

Tool-free model compatibility is committed/pushed and all three worktrees are synchronized clean. Palette CI passed; harness CI was pending at the last check. All three read-only preparations finished without file changes, and workers are stopped. Candidates for consideration after resuming: clickable project-file links in assistant replies using existing Files navigation; background permission taskbar attention through existing Tauri APIs; archive/restore chats using the existing per-chat journal. These are proposals, not started implementation. Files links are the smallest bounded candidate; archive/restore needs broader durable presentation work.

## Delivered: tool-free model compatibility

Explicit Plugins None with clean history preserves provider-default thinking and permits text-only models. Enabled/unspecified plugins or retained tool exchanges still require tool compatibility. Rust None means All installed; explicit UI None is Some(vec![]). Conversation uses pinned chat_has_tools on full history; Catalog resolves options. Public signatures, dependencies and tool-compatible effort discovery are unchanged.

Three worker handoffs are delivered: vibe_protocol authored three assistant-chat Rust files; shortcut_help_caller extended native admission coverage; palette_caller ran real-model Allow/Deny checks. Main ran combined Rust checks in the integrated worker checkout, copied byte-identical verified files into main, rebuilt, committed/pushed and synchronized. Native slot is free.

Verification passed: Rust formatting, all-target/all-feature Clippy, full workspace tests/build; owning chat tests; five hidden native cases (model-tools, plugin-picker, smoke); and two actual-model Allow once/Deny turns using the documented selector in disposable profiles. Controlled requests prove clean None omits both offers and the thinking-off override, while the same chat after a completed tool exchange retains compatibility with empty offers. Required live checks confirm enabled-plugin regression; no claim that the live model itself proves text-only incompatibility. UI production is unchanged from 104 passing units. README explains the history distinction.

## Next UI work

Keyboard help and palette delivered the preceding two visible outcomes before this harness correction. Re-rank two substantial UI outcomes from current design and installed Codex evidence. Do not repeat features already implemented: Files already has rich/source preview, image preview, two panes/resizers, tabs, full view, search and go-to-line. Inspect actual code before choosing the next interaction. Prepare independent Files/artifact, notification/Activity and settings/navigation gap checks; no speculative implementation or new services merely to occupy workers.

## Last delivered UI state

Command palette now exposes existing zoom/fullscreen/sidebar/theme/help actions. One keyboardHelp owner serves palette, Help and Ctrl+/. Native owners retain availability, serialization and subscriptions; Reset stays available during unknown scale. Full Rust checks/build, 104 UI units and nine distinct hidden native scenarios passed. Tests exposed palette close resetting editable selection before a modal handoff; its owner now restores the unchanged opening field before callbacks and consumes the snapshot once. Sidebar/theme tests wait for deferred action results. Native 200% and narrow screenshots were inspected.

Searchable Keyboard Shortcuts is committed/pushed with passing CI. It filters the existing HTML inventory, resets on open and preserves focus/draft selection. Its Done-close regression is fixed at the dialog owner. Plugins browser and text reuse are also committed/pushed with passing CI. Browser uses bounded existing PluginSet catalog inspection and composer selection; text reuse creates an independent unsent draft without history, attachments or grants. Earlier menus/Edit/fullscreen/zoom, Files, Activity, Settings and generic consent are verified. Synthetic composition guards were tested; no actual OS IME claim. No installer release was created. app.ts remains at its handwritten size bound.

## Review and boundaries

The required VibeLight Cleanup Plan was returned in chat: all seven frozen outlines complete, both local passes, cross-target comparison and independent challenge. Of twelve verified findings, tool-free compatibility is now implemented and verified. Other bounded behavior candidates are UUID alias deletion guard, recovered terminal timing and MCP setup ordering; eight contract/documentation/decoder-coverage corrections remain. No ownership move earned its cost; artifacts stay local. Do not regenerate merely because of a refresh.

Project Review, Skills, Terminal cancellation/trusted-helper and journal compaction gaps remain in [runvil-gaps.md](runvil-gaps.md); no Assistant scaffolding to compensate. Never runvil-engine/runvil-harness even transitively; runvil-engine-types allowed, runvil-harness-journal prohibited. One runvil-journal per chat. Plugins own behavior/policy/enforcement/resources; Host stays generic. Allow once, Deny and memory-only Disable approvals until restart remain; no permission persistence. Codex is guidance with independent implementation; ignore design/reserve.
