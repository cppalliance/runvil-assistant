# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

First reproduce the shutdown timeout on Actions 52063062958 (project test passed,
first desktop timed out after closing via the title bar). Rerun started. Check
closing with pending HTTP, a live socket and unsaved drafts. Then ask for a
line from a project file. The user reviews the exact project,
virtual path and line range. Only the approved Read sees the rooted,
read-only file. Never expose the host path to the provider. Keep Shell and
nonproject chats isolated. Verify failure, refusal and success with a
temporary file, the real standard plugin and a local provider. Use
runvil-vfs RealBackend::rooted, Writability::ReadOnly, VfsRef::builder
and an exact path policy. Use only the selected project's server-side ID.

## Where to resume

Add new project via the sidebar or Ctrl+O. The native picker chooses a
folder. The webview receives its ID and label. Chats and saved drafts group
beneath it, and search reveals a collapsed group. No project access yet. Public text accompanying tool calls now appears
between dimmed groups. Expand one during a turn and it stays open even
after the final answer. See target/timeline.png.
Rust socket tests inject the picker. The desktop test uses a saved folder.
The desktop can send and stop streaming requests, switch drafts, keep
completed exchanges in memory and recover the composer on errors.
The context ring uses the last response's total token count and the Runvil
model profile's limit. It hides when either is missing or the model changes.
Unsent first messages persist under the app's local data folder. Select a
draft, edit it, close and relaunch. A failed write keeps the lease and
warns until a later edit saves. No attachment bytes or history saved.
The test redirects RUNVIL_ASSISTANT_DATA_DIR into a temporary profile. The
picker lists saved Runvil roles and recent choices as well as manual entry.
Load models queries just the selected Runvil provider. Escape cancels the
lookup. No inference or model discovery request at startup.
Loaded providers refresh their own context windows and effort levels via
Runvil's verified model descriptors. Other models use local profiles.
Each turn freezes its settings, including follow-ups. Choosing another
model resets the effort.
Choose, drop or paste up to eight files. UTF-8 text names must differ,
64 KB combined. PNG and JPEG total 4 MB, sent as inline Runvil image
blocks without filenames or shell copies. Earlier selections survive a
bad batch. Click a thumbnail to open the image, navigate within that
message with arrow keys, and press Escape to return to the thumbnail. Completed
answers support Markdown, tables, copying and wrapping code. Copy message
preserves the original prompt without attachments. Links and images in
provider Markdown stay inert. Tests use a local HTTP provider via the Runvil
client. No live provider calls. Shell is the actual linked Runvil Bashkit
plugin. Read comes from the standard plugin, limited to the same private
files. Both use runvil-plugin and the standalone harness-plugin-loader.
No engine or orchestration runner. Each approved call can use the turn's
private runvil-vfs memory files. The approval shows the attachment copy's
virtual path. The desktop test verifies the copy disappears on the next
turn. No host mounts. Expanding Worked for, Ran
a command, then Shell shows copyable script, output and the reported exit
code. Each decision is scoped to both turn and step. See README.md for commands.
Ctrl+K searches chat titles and draft text. Rename via the sidebar menu
or Ctrl+Alt+R. Saved drafts retain custom names. The desktop supports Ctrl+B,
Ctrl+Shift+S, Ctrl+Alt+Left and Right, bracket
equivalents and Ctrl+Alt+A for the next chat waiting for approval.
Long replies can be read while streaming. Scroll to bottom resumes following.
Delete via the sidebar or Ctrl+Shift+Delete with confirmation. The Rust
server acknowledges removal, then the UI updates draft storage.
Use tools/build-portable.ps1 to build and exercise the Windows ZIP from
an isolated directory. Last verified at d2f8ff8.
Check Actions and PR feedback after each commit. Green through d2f8ff8.
Check project folders and timeline.
The real WebView2 test uses a temporary standard
user on disposable GitHub runners, with its own profile. Verify each push.

VibeLight reviewed both outlines at 7c15d22. Next run at 50 commits after
7c15d22 (commit 51), then every 50. The wire protocol now generates TS
declarations and a test checks drift.

## Runvil gaps for the owner

The replay journal in runvil-journal depends on runvil, which depends on
runvil-engine. Leave journal integration pending until it can be used
independently. Assistant-specific draft and sidebar state belong in this
repo. Do not duplicate Runvil run recording.

## Reference

Measure against the user's real Codex screenshot in Temp named
codex-clipboard-16cb39bd-3a2e-47de-812d-4855de17d1fb.png. At 1121 × 758
CSS pixels (half size) the sidebar is 250 px, header 34 px, conversation
708 px wide with its composer 14 px above the bottom. Test both 1121
and 390 wide. Title bar uses exact-origin Tauri permissions and keeps the native frame
if setup fails. First pass includes menus and Runvil branding. Ctrl+/ lists
shortcuts. View switches the current window's theme. Use target/chat.png after a local desktop test.
Either installed Codex bundle is suitable. In app/resources/webview.asar
look up sidebarElectron.newThread, home.hero.workModeWhatShouldWeWorkOn
and --font-sans-default. See copyButton.copyCode and codeSnippet.wrap.enable
for the code block toolbar. Current vector controls still need exact comparison.
For activity, start with localConversation.workedFor and
localConversation.agentActivity.summary.commands.counted. Confirm gestures
and transitions in the running app.

## Candidates

- Resume a full conversation and recover after a broken socket.
- Read larger attached text files on demand, keeping them out of the initial prompt.
- Remove a project while keeping its chats. Limit the list with Show more.
- Quote selected answer text in a follow-up.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
