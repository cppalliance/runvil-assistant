# Runvil Assistant working memory

Read AGENTS.md and the API design rulebook. Other repositories are read-only. Work on master; never create topical branches or merge commits. Leave CONTINUITY.md unchanged.

## Completed: unused-code cleanup after Core tool adoption

Reviewed all 52 tracked Rust source files and removed unused implementations, fields, wrappers and obsolete compatibility paths. The user explicitly permits breaking saved-history compatibility. Current-format persistence, validation, reconnect and recovery remain supported; no actual user databases were deleted.

Project construction now takes only its root. MCP descriptors transfer into Core ToolSet without retaining a duplicate catalog. Removed the constant file-access mode, retained attachment names used only as a presence flag, unused output exit-code plumbing, redundant executor checks, unused callback traits/convenience APIs, and write-only journal terminal timing metadata. Current settings have one required theme. Drafts require valid, unique identities instead of repairing old saved data.

Removed old UI wire defaults, unused exports and dead CSS. Tests construct complete current saved state through a shared fixture helper. Preserve null Plugin selection as All, which remains an active choice. Conversation::checkpoint remains because cross-crate tests use it to verify live reconciliation; replacing that coverage would require more scaffolding. No whole subsystem or dependency was shown unused.

Three existing detached workers reviewed chat/plugins/MCP, protocol/threads/server, and desktop/build sources respectively. Main reviewed and integrated their changes. The user requested one local cleanup commit. Unrelated features remain paused.

## Verified state

Formatting, all-target/all-feature Clippy, full Rust workspace tests, generated protocol drift, UI type/lint checks and UI unit tests pass. The integrated debug desktop and fixture examples build. Dependency audit found no unused dependencies. Existing dependency boundaries are unchanged: never use runvil-engine or runvil-harness, including transitively.

Full hidden desktop coverage and focused reruns pass. Obsolete single-file assumptions were updated to the existing tab model, and New chat selectors now match exactly. Tests explicitly check tab closure, remaining tabs, local preview and no unintended sharing; these fixes needed no production behavior change. The configured real-model Allow once and Deny turns pass on the final binary with isolated profiles. No installer or release build was produced.

## Decisions and next action

The cleanup is complete and verified. Keep the existing detached worktrees synchronized with the local commit. Preserve strict validation, atomic saves, bounded retries and current recovery. No further implementation is active.

Remote push is not authorized: automatic approval review rejected the earlier direct push to master. No push permission has subsequently been supplied. Do not retry or bypass that rejection.

## Boundaries and backlog

Keep Plugin permission enforcement decentralized. Preserve Allow once, Deny, and visibly indicated in-memory Disable approvals until restart. STD and Web remain static; other enabled Plugins use Core progressive discovery. Disabled Plugins remain unavailable. Context-budget extraction and public history compaction remain upstream work in runvil-gaps.md. Unrelated UI features remain paused.
