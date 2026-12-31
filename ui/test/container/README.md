# Unattended native GUI checks

Run the real Linux Tauri application inside an isolated Xvfb display with
WebKit2GTK and `tauri-driver`. A local inference fixture supplies deterministic
answers. Native Save commands and dialogs are never mocked.

```powershell
./ui/test/container/run.ps1 -Suite smoke
./ui/test/container/run.ps1 -Suite save-copy
```

```sh
bash ui/test/container/run.sh smoke
bash ui/test/container/run.sh save-copy
```

`smoke` works on the baseline application: choose a model, submit a message,
observe streaming and completion, and retain a follow-up draft. `save-copy`
also requires the loaded-chat export feature. It cancels an actual native
dialog, checks the disposable existing file is unchanged, then selects that
file in a new dialog, confirms replacement and checks exact UTF-8 bytes.
The harness reads the native dialog's destination and replacement prompt
through AT-SPI before activating its buttons; all input stays inside Xvfb.

Use `-Source <checkout>` or the shell launcher's second argument to test another
checkout with the same image. The PowerShell launcher finds Docker on PATH or
in Docker Desktop's standard user/system locations; `-Docker <executable>`
overrides discovery. Source is mounted read-only; build inputs are
copied into a Docker volume and touched before each build so switching
worktrees cannot reuse stale bundled assets. Host `target`, `node_modules`,
Git metadata and profile directories are not used. No host display, Docker
socket or user credentials are mounted.

The container runs as a nonroot user with eight build jobs, an isolated D-Bus
session and fresh application/credential directories. Only its own virtual
desktop receives `xdotool` input. Image building and dependency fetching need
network access; model requests use the loopback fixture. Build and GUI phases
have explicit timeouts. The two named volumes cache Linux build/dependency
data; no unrelated Docker containers or volumes are changed.
The named `runvil-assistant-gui-test` container is visible while it runs and
remains stopped afterward for inspection. The next run recreates only this
Compose project's test container; no idle service is started to keep it running.

Logs, screenshots, `result.json` and the verified export go to
`target/gui-test/<suite>/`. A failed check exits nonzero and captures the
virtual display. Each run clears only its named output artifacts and removes
its own temporary profile after preserving screenshots and export evidence.
These Linux checks complement the Windows desktop tests;
they do not establish Windows-specific native-dialog behavior.

The setup follows Tauri's official [WebDriver CI guide](https://v2.tauri.app/develop/tests/webdriver/ci/)
and [manual setup](https://v2.tauri.app/develop/tests/webdriver/manual-setup/).
Base image digests are pinned in the Dockerfile; installed tool versions are
recorded in build logs.
