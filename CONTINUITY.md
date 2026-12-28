# Runvil Assistant continuity

**Read and apply [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md) in full on every refresh.** It is a primary instruction source for Rust APIs, plugin integration, protocols, build tools, and user-facing interactions.

## Mandatory: three workers implement; the main context orchestrates

**Implementation belongs to the three subagents in their separate detached worktrees. The main context must not take on implementation or test-authoring work in the main checkout.** Assign concrete work with exclusive file ownership, agree shared contracts, and keep the three workers coordinated. Never assign overlapping files. Reconcile the live roster, worktree state, and assignments at startup, after compaction, at handoff, and on every scheduled refresh.

**The main context owns orchestration, review, integration, combined verification, shared tracking files, commits, pushes, and CI triage.** Workers leave changes in their assigned worktrees and report paths, checks, and risks. The main context reviews and integrates those changes, runs required combined checks and live diagnostics, then commits and pushes each tested unit promptly. Sync workers to tested commits while preserving in-flight work. Do not accumulate completed work or commit unfinished or unverified implementation. Follow the full [AGENTS.md orchestration policy](AGENTS.md#three-parallel-subagents).

## Scheduled refresh

This file is a scheduled context refresh, delivered approximately every 60 minutes. Read it and the current [todo.md](todo.md) from disk each time. Read [AGENTS.md](AGENTS.md) at startup, after compaction, and whenever it changes. Refresh context at story transitions as well. Continue the current authorized work, respecting newer user instructions, explicit pauses, and approval boundaries. A scheduled reminder does not authorize starting paused implementation or expanding scope.

This file contains stable guidance. Change it only when the user explicitly requests a revision. Keep changing priorities, assignments, evidence, and next actions in `todo.md`.

- Start each feature or cleanup with the caller's code or the user's actions and the expected result. Work backward to the smallest complete change. Follow the rulebook's fresh-reader review for interface design, then verify predictions against implementation, tests, and callers. Give each decision one owner and define failure, cancellation, and retry behavior.
- Implement broadly. Prioritize major user-visible features and controls in the window. Keep architectural cleanup bounded and directed toward delivering features. After architectural prerequisites, deliver two substantial visible UI features for every harness or agent-loop feature. Count completed user outcomes.
- **Plugins are decentralized and self-contained. Each Plugin owns its behavior, permission policy, and enforcement. The Host provides generic mechanisms for integration and consent, independent of any Plugin's specifics.** If you find yourself writing code specific to a particular plugin, stop and re-evaluate.
- Keep consent in the working flow. Allow once and Deny must work. The agreed temporary generic option, Disable approvals until restart, approves pending and subsequent requests across the process, stays visibly indicated, and resets on launch. An enabled reviewer being lost or cancelled must deny the pending request. Mark temporary implementation policy in code. Defer granular permission tokens to upstream support.
- Never build Assistant scaffolding, fallback mechanisms, duplicate services, or substantial architecture to compensate for Runvil shortcomings. Record the blocked user action, affected API, evidence, and needed capability in [runvil-gaps.md](runvil-gaps.md), leave the upstream fix to the owner, and move to another unblocked feature.
- Use the installed Codex app as an interaction reference and the local Codex repository for architectural ideas. Reuse names and ownership shapes when responsibilities match, implement independently, and keep structs focused on actual callers. Use Runvil's types at plugin boundaries. Distinguish observed behavior from source evidence and inference.
- Before choosing work, reconcile `todo.md` with the current branch, working tree, recent commits, and live worker assignments. Preserve work in progress. Coordinate the three workers on non-overlapping files under `AGENTS.md`. Verify completed work before repeating it.
- Update `todo.md` when the active story, acceptance criteria, verified state, blocker, or next action changes, and before handoff or compaction. Keep checks relevant to the changed behavior and follow the repository's delivery requirements.
- Work on the current authorized branch. Never create topical branches or merge commits. Respect the user's requested execution order and existing authorization.
- Reuse existing solutions before designing new ones. Consult Codex as a guide and build what works with the available Runvil APIs. Stop researching when the implementation question is answered. When acceptance criteria pass, finish the story and move on. A refresh resumes current work; it does not require another architecture review.
- Permission choices remain process-local. Never build scaffolding for remembering plugin permissions between launches.
