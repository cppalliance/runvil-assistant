# Runvil Assistant working memory

Read AGENTS.md and the API design rulebook. Other repositories are read-only. Work on master; never create topical branches or merge commits. Leave CONTINUITY.md unchanged.

## Completed: runvil-core context migration, static terminal linking, and self-hosted CI

Updated Assistant to the unified `runvil-core` monorepo pin, replaced `runvil-lua` and `budget.rs` with `runvil-context` (`Conversation`, `Projection`, `Record`, `SharedItem`, `TokenBudget`, and `UsageAnchor`), shared one `BrokerPool` on `Catalog`, statically linked `plugin-terminal` behind Core progressive discovery (`OfferMode::Dynamic`), and switched `.github/workflows/ci.yml` to the self-hosted `runvil` Windows runner group.

## Active: upstream Core migration and inference refactor

**Paused at the user's request.** The user is editing root and nested AGENTS.md files and READMEs. Do not resume work until they say they are done. Then reread all changed instructions and READMEs, preserve their edits, and include all repository changes (theirs and ours) in the next commit. No refactor commit or push has happened. The root AGENTS.md is already user-modified; do not restore or overwrite it.

The user authorized fixing the upstream Core migration and refactoring inference into cohesive crates with small public APIs, removing Assistant machinery where Core already owns it. Follow the API design rulebook. Preserve send, tool consent, Stop, reconnect, durable recovery and model-selection behavior. Use Core journal, context, broker, tools and scheduler through public APIs; never add Engine/Harness dependencies or modify upstream repositories.

Acceptance: current upstream pin builds; journal integration uses current Core APIs with blocking storage off async executor; model discovery/inference policy has one owner independent of chat/tool orchestration; window jobs reuse Core scheduling where appropriate. Full Rust and UI checks, desktop recovery/consent/model scenarios and two configured local-model turns verify the integrated result. Keep incomplete or unverified work uncommitted.

Worker implementations are integrated and workers have stopped. Their detached worktrees retain implementation snapshots. Main owns the combined state and verification. No topical branches or merge commits.

The obsolete journal API is replaced. `assistant-journal` owns durable recording/recovery over synchronous Core storage; `assistant-inference` owns discovery and one-response policy. Chat no longer reexports unrelated services. Server uses Core Scheduler for window jobs. Journal cancellation, unknown commits, duplicate admission and safe closure have focused regression coverage.

## Verified state

Build and examples, formatting, all-target/all-feature Clippy, full Rust workspace tests (201 including doctests), generated protocol drift, UI type/lint checks and 104 UI unit tests pass. Engine and Harness remain outside the dependency graph. The full desktop suite passed 158 of 159 tests. The remaining provider-error recovery test was confirmed to wait for Core's roughly 60-second pacing window after HTTP 429: the diagnostic rerun passed all original assertions and sent exactly one recovery request. The final test now has a bounded 70-second preview wait and 90-second overall timeout, with diagnostic logging removed; rerun this final version after resuming.

The final MCP simplification removes a result trust/size postcheck already guaranteed by Core. All 19 MCP Rust tests and the focused MCP desktop scenarios pass. The two configured local-model Allow/Deny checks both failed because no tool permission request appeared; the cause is not yet diagnosed. No tests or commands remain running.

## Decisions and next action

After the user resumes: reread their updated instructions first. Run `npm test --prefix ui -- failures` with `ASSISTANT_TEST_HIDDEN=1` for the finalized pacing-aware test. Diagnose why the configured local model did not request permission before repeating live tests; do not assume model unavailability or an application defect from the current assertion alone. Relevant logs are `target/refactor-workspace-tests.log`, `refactor-clippy.log`, `refactor-desktop-tests.log`, `refactor-focused-desktop.log`, `refactor-recovery-diagnostic.log`, and `refactor-live-tests.log`. The last executable includes the integrated changes. Apply the updated commit requirements and include the user's edits in the next commit.

The user explicitly does not want database migration and authorized deleting old Assistant conversation databases. Three old journals were located in the default profile with no app running. Automatic approval review rejected both folder cleanup and narrower journal-file deletion with only “blocked by policy”; files remain. Do not implement a schema migration or automatic destructive startup behavior. Complete independent verification using disposable test profiles.

## Boundaries and backlog

Keep Plugin permission enforcement decentralized. Preserve Allow once, Deny, and visibly indicated in-memory Disable approvals until restart. STD and Web remain static; Terminal and MCP use Core progressive discovery. Disabled Plugins remain unavailable. Terminal workspace resource grants, helper packaging, and `runvil-context` summary/restore persistence remain tracked in `runvil-gaps.md`. Unrelated UI features remain paused.
