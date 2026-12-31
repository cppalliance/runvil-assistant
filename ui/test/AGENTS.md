# Desktop and live integration tests

Verify real WebView2 interactions against the compiled binary (`npm test` runs `cargo build --locked --quiet --bins --examples` first), loopback Axum server, disposable profiles and deterministic provider fixtures (`npm test --prefix ui -- <suite-or-area>`). Every run includes `smoke.test.mjs` and executes sequentially (`--test-concurrency=1`); across parallel worktrees on Windows, serialize `npm test` runs so real windows never compete for focus. Suite basenames (`<name>.test.mjs`) must remain globally unique across all subdirectories.

## Where files belong in `ui/test/`

Put deterministic end-to-end feature scenarios in `ui/test/<area>/<name>.test.mjs` matching the primary `ui/src/<area>/` owner (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/`, `transcript/`). Area-specific keyboard shortcut tests belong in the target feature's `ui/test/<area>/` folder rather than `ui/test/shell/`. Import `../desktop.mjs` and keep `ASSISTANT_TEST_HIDDEN=1` compatible by supplying Playwright fixtures or WebSocket intercepts instead of opening native OS modal pickers.

**When NOT to put a file in `ui/test/<area>/` (and where to put it instead):**
- **Shared harness, baseline gate and whole-window concurrency journeys** (`run.mjs`, `desktop.mjs`, `smoke.test.mjs`, `window.test.mjs` and multi-area `concurrent-*.test.mjs` suites) belong at **`ui/test/` root**.
- **Real-model diagnostics** (named `live-<topic>.mjs` so `run.mjs` skips `live/` and `container/`) that talk to configured Runvil providers belong in **`ui/test/live/`**.
- **Containerized Linux/GTK sessions** and AT-SPI native-dialog checks belong in **`ui/test/container/`**.
- **Pure in-memory state, protocol or parser logic** belongs in **`ui/unit/<area>/`** so checks run in Node in milliseconds.
