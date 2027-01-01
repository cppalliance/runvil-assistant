# Runvil Assistant

- Keep all application code inside top-level directories named `crates/` or `ui/` (release packaging scripts live in `tools/`).
- Keep local checks aligned with CI: if it passes locally, it should pass remotely (`cargo test --locked -p build-xtask`, `npm run check --prefix ui`, `npm run test:unit --prefix ui`, `cargo fmt --all --check`, `cargo clippy --locked --workspace --all-targets --all-features -- -D warnings`, `cargo test --locked --workspace --all-features`, plus serialized `ASSISTANT_TEST_HIDDEN=1` desktop suites and real-model live turns when touching inference, tools, or consent).
- Fix warnings and surplus output at the source so tool output stays quiet and cheap.
- While major version is 0, there are no users: never add backward-compatibility features or legacy code, and never describe how it used to work.
- Never commit plan files or scratch logs to the repository.
- Every crate and every UI source or test area directory has an `AGENTS.md` starting with `# <name>` and one short paragraph (under 80 words) in plain, short sentences without chained clauses: one sentence stating its single responsibility, one stating what it refuses to own or depend on, and up to two on its most surprising constraints. Omit lists of files, symbols, counts, tools, Packs, and dependencies, and do not repeat root rules. If a crate's responsibility does not fit in one sentence, split the crate.
- Every aggregate directory (`crates/`, `ui/`, `ui/src/`, `ui/unit/`, `ui/test/`) has an `AGENTS.md` starting with `# <Family>` and one short paragraph (under 80 words): what its children have in common, what belongs in a subdirectory, what stays at the root, where exceptions go, and why. Follow with family-wide rules that apply to everything below it. Omit lists of crates, files, symbols, counts, and dependencies, and do not repeat root rules.
- A line stays in any `AGENTS.md` only if it is non-obvious (not clear from code, types, or manifests), stale-proof (names no files, symbols, counts, or dependency lists), at the right level (applies to everything below it without repeating an ancestor), and actionable (prevents a real mistake or changes an edit decision). Rewrite a critical rule without the names if it fails only stale-proof; otherwise move detailed behavior to code comments or docs.

## Purpose

Build an interactive development environment modeled on Codex. A user works with models and tools to inspect, change, and verify work on their computer. Deliver the local harness first. Eventually a user should be able to control that same computer from another device through our cloud. Keep work and authority on the computer doing the work. A window is one client: keep client shell capabilities (local file export, window chrome, device appearance, and notifications) separate from host machine state (conversations, projects, files, models, and tools), and never require a physical display or native modal on the host to answer a client command. Defer cloud services, remote access, and speculative interfaces until requested.

## Choose the work

Follow the current request. During autonomous development read `CONTINUITY.md`, `TODO.md`, and `SPEC.md` before starting. Track feature checklists with `[ ]` and `[x]` in `SPEC.md`; only the coordinator updates `SPEC.md` after verification passes. Prioritize substantial, usable window features. Use `WORKFLOWS.md` and observed Codex interactions for ideas. Skip Dots, Spaces, Pets, Micro, Skydive, and Sites.

## Consult Codex first

When starting work in an area, check the corresponding implementation in the read-only sibling repository `../codex/`. Always do this before making a key architectural decision, even in familiar code. Scale the investigation to how much Assistant already implements. For a small change to established behavior, a focused comparison may suffice. For new or lightly implemented areas, trace the user action through Codex's callers, implementation, and tests to understand who owns each decision and how failures are handled.

Distinguish observed behavior from inference. Judge the design against Assistant's needs and Runvil's public capabilities. Explain significant departures and stop exploring once you can justify the decision. Implement independently; never copy code or require Codex at build or runtime.

## Build on Runvil

Assistant owns the user experience and application decisions. Use public Runvil facilities for reusable mechanisms. Check the version Assistant actually consumes. Keep the Runvil Engine and Harness out of the entire dependency graph. Treat other repositories as read-only.

Before building substantial infrastructure, ask whether another application would need the same mechanism. If the Engine already implements it privately, request extraction. If it is generally useful and missing, request an extension. In either case leave the owner a note in `GAPS.md` with the blocked user action, evidence, needed guarantee, and acceptance example. Stop that portion and pick independent work immediately. Never change Runvil, duplicate its internals, or build a temporary substitute.

## Engineering discipline

Start from a concrete user action. Use these rulebooks where applicable:

| Rulebook | Description |
| --- | --- |
| `../tools-public/rulebooks/api-design-rulebook.md` | A guide for designing and reviewing software interfaces from the caller's perspective, backed by a fresh-reader defect check. Use it before designing, implementing, or reviewing public APIs, user flows, or module boundaries. The goal is to ship the smallest interface that makes the common safe action easy, rules out invalid states, assigns each decision one owner, and makes failure, timeout, cancellation, and retry behavior explicit. |
| `../tools-public/rulebooks/docs-rulebook.md` | A guide for writing and testing documentation for a capable colleague who is new to that part of the project. Use it when writing or reviewing guides, doc comments, error messages, or any reference material that helps someone decide what to do next, and check drafts with a fresh reader. The goal is to lead with the answer, explain consequences and failure recovery in plain language, and stop once the reader can proceed. |
| `../tools-public/rulebooks/html-css-rulebook.md` | A reference for modern HTML and CSS covering semantic markup, forms, media, layout, custom properties, cascade layers, accessibility, responsive design, performance, and tooling. Load it before writing, reviewing, or cleaning up markup or stylesheets, consulting the relevant section alongside the binding rules. The goal is accessible, responsive, fast pages built with native semantic HTML and maintainable low-specificity CSS. |
| `../tools-public/rulebooks/spa-server-rulebook.md` | A guide for organizing, building, and testing Rust crates that serve an embedded TypeScript single-page app with Axum. Use it when working on feature layout, route policy and browser checks, atomic file saves, generated protocol types, background tasks, WebSocket or SSE streams, OpenAI-compatible stream decoding, or server tests. The goal is a maintainable server where browser security, file safety, deadlines, cancellation, reconnects, and streaming errors are explicit and tested end to end. |
| `../tools-public/rulebooks/rust-rulebook.md` | A reference covering Rust project layout, naming, idioms, ownership, error handling, API design, modules, workspaces, dependencies, rustdoc, testing, lints, performance, async, and `unsafe`. Load it before writing, extending, or reviewing Rust code, applying the non-negotiable rules on every edit and consulting topic sections as needed. The goal is idiomatic, safe, well-tested Rust with clean ownership, explicit `Result` errors, manifest-declared lints, and verified dependencies. |
| `../tools-public/rulebooks/typescript-rulebook.md` | A reference covering TypeScript configuration, type discipline, `as const` replacements for enums, imports, error handling, async patterns, runtime schema validation, naming, React patterns, testing, linting, and builds. Load it before writing, reviewing, or cleaning up TypeScript code, consulting individual sections alongside the binding rules. The goal is strict, bundler-friendly TypeScript that validates untrusted data at every boundary, avoids `any` and barrel files, and catches bugs early through types and type-checked lints. |

Apply the API design rulebook in `../tools-public/rulebooks/` before design or implementation, and load the relevant language and server rulebooks. Verify success, cancellation, failure, and safe retry. Keep this file stable and change permanent instructions only on explicit request.
