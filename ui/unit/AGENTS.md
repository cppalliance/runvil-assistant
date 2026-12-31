# UI unit tests

Run fast, deterministic in-memory JavaScript and TypeScript unit tests in Node (`npm run test:unit --prefix ui`), or run one file directly with `node --test ui/unit/<area>/<name>.test.mjs` (`npm run test:unit --prefix ui -- <arg>` still expands the full glob). Mirror `ui/src/<area>/` subdirectories so each slice owns its source and unit coverage together. Restore any `globalThis` overrides in `t.after(...)`, and bundle coupled modules in a single `esbuild` pass when they share a private `WeakMap` registry.

## Where files belong in `ui/unit/`

Put isolated module tests (`*.test.mjs`) and single-area stubs inside the matching `ui/unit/<area>/` subdirectory (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/`, `transcript/`), governed by that directory's `AGENTS.md`. Bundle TypeScript under test with `../load-source.mjs`.

**When NOT to put a file in `ui/unit/<area>/` (and where to put it instead):**
- **Shared unit infrastructure and cross-area fakes** (`load-source.mjs`, `check-scope.mjs`, and plain stubs imported by tests in two or more areas such as `plain-turn.mjs`) belong at **`ui/unit/` root**, never duplicated across subdirectories or hidden inside one area.
- **Pure Node unit tests for test-runner helpers** (such as `live-model.test.mjs`) that test `ui/test/` harness modules rather than a `ui/src/<area>/` slice belong at **`ui/unit/` root**.
- **Put scenarios requiring layout geometry, CSS, WebView2 APIs, Tauri IPC or the real Rust Axum server and WebSocket handshake** in **`ui/test/<area>/<name>.test.mjs`** (or `ui/test/` root when cross-cutting).
