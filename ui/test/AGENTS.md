# Desktop and live integration tests

Verify real WebView2 interactions against the compiled binary (`pretest` runs `cargo build --locked --quiet --bins --examples`), loopback Axum server, disposable profiles and deterministic provider fixtures (`npm test --prefix ui -- <suite-or-area>`). Every run includes `smoke` and executes sequentially (`--test-concurrency=1`); across parallel worktrees on Windows, serialize `npm test` runs so real windows never compete for focus. Suite basenames (`<name>.test.mjs`) must remain globally unique across all subdirectories.

## Where files belong in `ui/test/`

Put deterministic end-to-end feature scenarios in `ui/test/<area>/<name>.test.mjs` matching the primary `ui/src/<area>/` owner (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/`, `transcript/`). Area-specific keyboard shortcut tests belong in the target feature's `ui/test/<area>/` folder, not `ui/test/shell/`. Import `../desktop.mjs` and keep `ASSISTANT_TEST_HIDDEN=1` compatible by avoiding native OS modal pickers.

**When NOT to put a file in `ui/test/<area>/` (and where to put it instead):**
- **Shared harness, baseline gate and whole-window concurrency journeys** (`run.mjs`, `desktop.mjs`, `smoke.test.mjs`, `window.test.mjs` and `concurrent-*.test.mjs` spanning shell, chats and turns equally) belong at **`ui/test/` root**.
- **Real-model diagnostics** (`live*.mjs`, never named `*.test.mjs`) that talk to configured Runvil providers belong in **`ui/test/live/`** (`run.mjs` skips `live/` and `container/`), while pure Node mock-timer tests for live helpers belong at **`ui/unit/` root**.
- **Containerized Linux/GTK sessions** and AT-SPI helpers belong in **`ui/test/container/`**.
- **Pure state, protocol or parser logic** that needs neither WebView2 nor the Rust server belongs in **`ui/unit/<area>/`** instead so checks stay sub-second.
