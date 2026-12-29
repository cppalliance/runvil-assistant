# Runvil Assistant working memory

Read AGENTS.md and the API design rulebook. Other repositories are read-only. Work on master; never create topical branches or merge commits. Leave CONTINUITY.md unchanged.

## Completed: Core tool catalog and progressive discovery

The user resumed work specifically to refactor tool exposure onto current runvil-core, prioritizing reuse and less Assistant code over exact preservation of existing behavior. Direct Core dependencies now use the current tool-extraction revision. Enabled STD and Web tools are static; all other enabled Plugins are dynamic. Disabled Plugins remain unavailable. Core owns catalog validation, search and call resolution through one rendered ToolSet.

Removed parallel local tool handlers, MCP offers/routes, and Assistant's former MCP tool-count/offer-size gates. Rendering and optional MCP connection now build the final catalog together. Turn workspace preparation does not validate an unrendered catalog; private replay and input-size checks precede rendering/discovery. The Plugin still owns its underlying catalog and transport limits, argument validation, permission enforcement and execution.

Discovery retains outer call IDs, output trust and error status. Discovery calls use the existing turn limits. Unknown calls are recorded as failed activity instead of a pre-resolution blocked notice. Activity names the outer CallDynamicTool; permission metadata describes the actual target operation and inner arguments. Existing durable checkpoints and call/reply pairing remain authoritative. Production Rust source decreased by 42 lines; added tests cover the new behavior and preparation path.

## Verified state

Full workspace tests, all-target/all-feature Clippy, formatting, UI type/lint checks and all UI unit tests pass. The integrated debug desktop and fixture examples build. The resolved dependency graph excludes runvil-engine and runvil-harness. The Web Plugin retains a private dependency on the preceding Core revision across its unchanged Plugin SDK boundary; Assistant's direct dependencies share the new revision.

Hidden desktop coverage passes for MCP discovery/schema lookup, a catalog beyond the former limits, exact outer history IDs/arguments, generic consent and recovery, reconnect and stopped unknown outcomes, tool budgets, large output, plugin selection, reload and smoke. The two configured local-model desktop turns (Allow once and Deny) pass with isolated profiles. Two obsolete test expectations were corrected: unknown calls now produce failed activity, while stopped Plugin consent metadata still contains inner arguments. No production failure was found in those scenarios. No installer or release build was produced.

Three workers used existing detached worktrees with non-overlapping ownership. Main reviewed and integrated their changes; native sessions were serialized. No further implementation is active. Remote CI remains separate from the completed local verification; do not wait for it or start unrelated features.

## Boundaries and backlog

Keep Plugin permission enforcement decentralized. Preserve Allow once, Deny, and visibly indicated in-memory Disable approvals until restart. Do not add remembered permissions. Keep thread durability, reconnect, workspace resources, server selection and credential freshness in Assistant. Never depend on runvil-engine/runvil-harness transitively; runvil-engine-types is allowed.

Context-budget extraction and public history compaction remain upstream work in runvil-gaps.md. This task does not adopt Lua MessageList or implement context scaffolding. Other existing gaps remain with their upstream owners. Unrelated UI candidates (file links, taskbar attention, chat archive/restore) remain paused; do not resume them without user direction.
