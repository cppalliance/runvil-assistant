# Runvil Assistant

Build an interactive development environment modeled on Codex. A user works with models and tools to inspect, change and verify work on their computer. Deliver the local harness first. Eventually a user should be able to control that same computer from another device through our cloud. Keep work and authority on the computer doing the work. A window is one client. Defer cloud services, remote access and speculative interfaces until requested.

## Choose the work

Follow the current request. During autonomous development read CONTINUITY.md and TODO.md before starting. Prioritize substantial, usable window features. Use WORKFLOWS.md and observed Codex interactions for ideas. Skip Dots, Spaces, Pets, Micro, Skydive and Sites.

## Consult Codex first

When starting work in an area, check the corresponding implementation in the read-only sibling repository `../codex/`. Always do this before making a key architectural decision, even in familiar code. Scale the investigation to how much Assistant already implements. For a small change to established behavior, a focused comparison may suffice. For new or lightly implemented areas, trace the user action through Codex's callers, implementation and tests to understand who owns each decision and how failures are handled.

Distinguish observed behavior from inference. Judge the design against Assistant's needs and Runvil's public capabilities. Explain significant departures and stop exploring once you can justify the decision. Implement independently; never copy code or require Codex at build or runtime.

## Build on Runvil

Assistant owns the user experience and application decisions. Use public Runvil facilities for reusable mechanisms. Check the version Assistant actually consumes. Keep the Runvil Engine and Harness out of the entire dependency graph. Treat other repositories as read-only.

Before building substantial infrastructure, ask whether another application would need the same mechanism. If the Engine already implements it privately, request extraction. If it is generally useful and missing, request an extension. In either case leave the owner a note in GAPS.md with the blocked user action, evidence, needed guarantee and acceptance example. Stop that portion and pick independent work immediately. Never change Runvil, duplicate its internals or build a temporary substitute.

## Engineering discipline

Start from a concrete user action. Apply the API design rulebook in `../tools-public/rulebooks/` before design or implementation, and the relevant language and server rulebooks. Verify success, cancellation, failure and safe retry. Keep checks aligned with CI and fix warnings at their source. During initial development avoid legacy compatibility layers. Keep plans and scratch logs out of Git.

Keep this file stable. Change permanent instructions only on explicit request. Put each decision at the narrowest shared scope. Under `crates/` or `crates-<family>/`, give each crate an AGENTS.md with its name and one paragraph under 80 words covering responsibility, exclusions and surprising constraints. Keep shared rules at the family root. Prefer durable decisions over implementation inventories.
