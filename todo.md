# Runvil Assistant working memory

Read AGENTS.md and the API design rulebook. Other repositories are read-only. Work on master; never create topical branches or merge commits. Leave CONTINUITY.md unchanged.

## Completed: runvil-core context migration, static terminal linking, and self-hosted CI

Updated Assistant to the unified `runvil-core` monorepo pin, replaced `runvil-lua` and `budget.rs` with `runvil-context` (`Conversation`, `Projection`, `Record`, `SharedItem`, `TokenBudget`, and `UsageAnchor`), shared one `BrokerPool` on `Catalog`, statically linked `plugin-terminal` behind Core progressive discovery (`OfferMode::Dynamic`), and switched `.github/workflows/ci.yml` to the self-hosted `runvil` Windows runner group.

## Verified state

Formatting, all-target/all-feature Clippy, full Rust workspace tests, generated protocol drift, UI type/lint checks, UI unit tests, binary/example builds, and dependency-graph checks pass. Existing dependency boundaries are unchanged: `runvil-engine`, `runvil-harness`, and `runvil-lua` stay out of the workspace graph.

## Decisions and next action

Push to the user's fork and open a pull request against upstream. Keep the detached worktrees synchronized after landing.

## Boundaries and backlog

Keep Plugin permission enforcement decentralized. Preserve Allow once, Deny, and visibly indicated in-memory Disable approvals until restart. STD and Web remain static; Terminal and MCP use Core progressive discovery. Disabled Plugins remain unavailable. Terminal workspace resource grants, helper packaging, and `runvil-context` summary/restore persistence remain tracked in `runvil-gaps.md`. Unrelated UI features remain paused.
