# UI unit tests

Run fast, deterministic in-memory tests in Node without building Rust or opening WebView2. Run all unit tests with `npm run test:unit --prefix ui`, or run one file directly with `node --test ui/unit/<area>/<name>.test.mjs` (`npm run test:unit -- <arg>` still expands the full glob). Mirror `ui/src/<area>/` subdirectories so each slice owns its source and unit coverage together.

## Where files belong in `ui/unit/`

Put isolated module tests (`*.test.mjs`) and single-area stubs inside the matching `ui/unit/<area>/` subdirectory (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/`, `transcript/`), governed by that directory's `AGENTS.md`. Bundle TypeScript under test with `../load-source.mjs`.

**When NOT to put a file in `ui/unit/<area>/` (and where to put it instead):**
- **Shared unit infrastructure and cross-area fakes** (`load-source.mjs`, `check-scope.mjs`, and plain stubs imported by tests in two or more areas such as `plain-turn.mjs`, `plain-composer.mjs`, `history-view.mjs`, `code-reader.mjs`) belong at **`ui/unit/` root**, never duplicated across subdirectories or hidden inside one area.
- **Pure Node unit tests for test-runner helpers** (such as `live-model.test.mjs` and `live-progress.test.mjs`) that test `ui/test/` harness modules rather than a `ui/src/<area>/` slice belong at **`ui/unit/` root**.
- **Scenarios requiring layout geometry, CSS, WebView2 APIs, Tauri IPC or the real Rust Axum server and WebSocket handshake** do **not** belong in `ui/unit/` at all; put them in **`ui/test/<area>/<name>.test.mjs`** (or `ui/test/` root when cross-cutting).
