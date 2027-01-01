# Unattended native GUI checks

Run the real Linux Tauri application inside an isolated Xvfb display with
WebKit2GTK and `tauri-driver`. A local inference fixture supplies deterministic
answers. The `save-copy` suite uses real native Save commands and dialogs.

Run the Windows launcher from PowerShell 7 (`pwsh`):

```powershell
./ui/test/container/run.ps1 -Suite smoke
./ui/test/container/run.ps1 -Suite save-copy
./ui/test/container/run.ps1 -Suite project-selection
./ui/test/container/run.ps1 -Suite answer-sections
```

```sh
bash ui/test/container/run.sh smoke
bash ui/test/container/run.sh save-copy
bash ui/test/container/run.sh project-selection
bash ui/test/container/run.sh answer-sections
```

`smoke` works on the baseline application: choose a model, submit a message,
observe streaming and completion, and retain a follow-up draft. `save-copy`
also requires the loaded-chat export feature. It cancels an actual native
dialog, checks the disposable existing file is unchanged, then selects that
file in a new dialog, confirms replacement and checks exact UTF-8 bytes.
The harness reads the native dialog's destination and replacement prompt
through AT-SPI before activating its buttons; all input stays inside Xvfb.

`project-selection` follows the smoke check with a disposable project tree.
It selects files beyond the mounted rows, retains collapsed selections, cancels
without changing the draft, and checks that an oversized Add refuses the entire
batch. An explicit retry inserts all references in selection order and preserves
surrounding draft text. It verifies no additional model requests, previews or
source-file changes. It does not promise native Undo on WebKitGTK. This suite
intercepts only Save IPC and proves the interception before tree gestures;
unexpected Save calls fail the test without opening a chooser.

`answer-sections` receives a completed multi-heading answer from the fixture.
It filters duplicate headings, cancels without changing the selected draft,
and focuses the exact second duplicate with temporary focus attributes cleaned
up on departure. It verifies stale choosers retire after chat selection and
answer replacement, with no additional model work or Save calls. Save IPC is
intercepted and probed within this suite before its gestures. The screenshots
`answer-sections-open.png` and `answer-sections-target.png` record the chooser
and focused heading. This checks Linux focus and draft selection; it makes no
native Undo guarantee. The separate `save-copy` suite retains its real dialogs.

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
Run only one invocation at a time: the launchers share a dedicated Compose
project and named container, and do not support concurrent runs.

Logs, screenshots, `result.json` and the verified export go to
the selected Source checkout's `target/gui-test/<suite>/`, regardless of the
launch working directory. A failed check exits nonzero and captures the
virtual display. Each run clears only its named output artifacts and removes
its own temporary profile after preserving screenshots and export evidence.
These Linux checks complement the Windows desktop tests;
they do not establish Windows-specific native-dialog behavior.

Success requires a zero Docker exit and a fresh `result.json` with `passed:true`
and the matching suite. Before image building, the launcher replaces any old
result with `passed:false` and phase `starting`; the container records `building`
and `gui` phases. Missing, malformed, wrong-suite and incomplete results fail.
Nonzero Docker exits retain their exit code. Bash validates JSON using Node in
the existing GUI-test image through a bounded, noninteractive Compose run;
no host Node installation or extra user step is required.

Canceling stops this run; it never converts an incomplete result into success,
even when Compose returns zero. Forced termination may prevent a final screenshot
or profile cleanup. A `starting` result means current GUI artifacts are unavailable;
do not treat screenshots left by an older attempt as evidence for that run.
Retrying uses a fresh disposable profile. Only named runner artifacts are cleared.

Run launcher regressions explicitly with
`node --test ui/test/container/launcher.test.mjs`. They use fake Docker and
disposable source paths; PowerShell cases run on Windows and Bash cases on Linux.
The Windows regression cases require PowerShell 7 (`pwsh`) on PATH.
They are excluded from the desktop GUI test discovery.

The setup follows Tauri's official [WebDriver CI guide](https://v2.tauri.app/develop/tests/webdriver/ci/)
and [manual setup](https://v2.tauri.app/develop/tests/webdriver/manual-setup/).
Base image digests are pinned in the Dockerfile; installed tool versions are
recorded in build logs.
