# Runvil Assistant working memory

Read [api-design-rulebook.md](../tools-public/rulebooks/api-design-rulebook.md), applicable language rulebooks, [AGENTS.md](AGENTS.md) and this file. Hourly refresh reads the API rulebook, CONTINUITY.md and this handoff. Three workers implement in detached worktrees; main orchestrates, reviews, integrates, verifies, commits, pushes and synchronizes. Canonical upstream master pushes are authorized. Never create branches or merge commits. Other repositories are read-only.

**Keep going after verified checkpoints.** Land tested units promptly; track CI in background. Test locally with serialized hidden WebViews, never wait for the Windows runner. Native fixtures require normal local execution outside the tool sandbox with ASSISTANT_TEST_HIDDEN=1, not Windows administrator. Main authors no implementation or tests.

## Active story: menus and keyboard delivery

The user's menu/keyboard/zoom pass is verified. Commit and push the integrated unit, synchronize the three detached worktrees, and track its CI in the background. Main authors no implementation or tests. Continue broad visible work after delivery; do not expand this into a command framework.

- Worktree 1, journal_review: menus.ts, menu-only app.css and menus unit tests; handoff frozen. View exposes Files/full view/Activity, truthful availability, Ctrl+= hint, navigation and safe focus recovery. Native light dismissal cannot reopen a heading just clicked closed.
- Worktree 2, next_ui_review: shortcuts.ts, index.html and shortcut unit tests; handoff frozen. Help matches supported gestures; nested handled events/IME/AltGraph and modifier boundaries are respected; discrete commands ignore repeats. Disabled recognized app keys are consumed without dispatch. Existing native zoom owner required no changes.
- Worktree 3, file_controls_review: menus-shortcuts native suite and corrected stale post-Stop Send-label expectation; handoff frozen. Real keys/clicks, draft selection, pending approval identity, 200% scale and short-window menu scrolling verified. No native process remains active.
- Main: integration reviewed; required checks passed. Source delivery only, no new released installer. Existing handoffs stay frozen until synchronized. Workers continue independent read-only preparation meanwhile: worker 1 native Full screen/F11, worker 2 Edit menu targeting the focused editable control, worker 3 public-contract review and native acceptance. Confirm exclusive ownership before new edits.

Next menu outcomes: native Full screen/F11 and correct Edit menu targeting. Keep all three workers active on independent implementation, review or verification; do not leave completed handoffs idle during integration. Installed Plugins browser remains later work using existing metadata/catalog APIs, with no implementation yet. Project changes Review and local Skills discovery lack current upstream services; concrete evidence is in runvil-gaps.md. True conversation branching would need a durable prefix-import contract; opaque checkpoint reads already exist, so do not mislabel that as missing storage. A text-only new draft is a separate smaller promise.

## Last verified state

Menus and keyboard fixes passed UI checks, 72 units, Rust format/all-target/all-feature Clippy/workspace tests/build, and twelve distinct local native scenarios. Targeted rerun resolved the heading-click race and stale pre-Settings Send-label test. Full native200% and short390px menu captures inspected. Tabs/Zoom source and previous CI are already delivered successfully.

Tabs retain one renderer and no extra project bytes. Project/path identifies a project tab; selection rereads current bytes and retries visible failures. Attachment tabs use supplied snapshot identity and rebind chip state correctly. Closing active selects right neighbor otherwise left; inactive close preserves active. Last close resets full view, collapse retains tabs, chat/project changes release them. Existing bounded close history supports project metadata and weak snapshots. Five old native tests now assert surviving tabs before their original final-close/focus checks.

Zoom uses existing Tauri setZoom with one exact-origin Windows permission. One owner serves View and Ctrl-plus/minus/zero, confirms success, bounds50-200%, serializes latest target, and offers visible Retry/Reset. Reload/relaunch resets100%; no saved preference. Image dialog retains local zoom. Actual200% changes DPR/viewport while outer size stays fixed; close/reset remain usable. The ordinary screenshot helper crops native nondefault zoom; direct CDP capture provides the full image.

Earlier full-view Files/Quick open, message search/Copy turn, Activity, Settings, resizable two-pane Files, command palette and generic plugin selection are landed/verified with passing CI. Plugin metadata is discovered, null means all and empty means none; turns/queues capture choices. Existing draft/history persistence boundaries remain. Actual-model Allow once/Deny passed. No grants or approval mode persist.

## Verification and delivery

Use focused checks for changed behavior, then required integrated Rust/UI checks and relevant serialized native scenarios. Inference/tools/consent changes require two actual-model turns with the configured local model; UI-only work reuses prior evidence. Copy frozen reviewed handoffs to the verification worktree, then to main after passing. Check matching committed content before advancing detached worker indexes; preserve in-flight work. Commit each tested unit, immediately report its SHA/outcome/local validation, push and synchronize. Never wait for CI, but triage failures promptly. No released installer was created for these source commits.

## Hard boundaries

Terminal remains deferred on documented cross-turn cancellation and trusted-helper gaps; canonical Core/SDK/Terminal APIs unchanged at last check. No Host session/sandbox workaround. Broad visible work first, two UI outcomes per harness outcome; do not invent harness work to occupy a slot. Integrate Runvil; record blocked user actions/APIs/evidence in [runvil-gaps.md](runvil-gaps.md) and move on. Never runvil-engine/runvil-harness even transitively; runvil-engine-types allowed, runvil-harness-journal prohibited. One runvil-journal per chat. Plugins own behavior/policy/enforcement/resources; Host integration stays generic. Allow once, Deny and memory-only Disable approvals until restart remain. Codex is guidance with independent implementation; ignore design/reserve. Keep handwritten TS within size rule.
