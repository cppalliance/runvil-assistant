# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Use the filter beside Search to show or hide Pinned and Projects.
Leave the open chat, project access and search results alone. Check
mouse, keyboard and narrow layout. See sidebar.recents.showSections.

## Where to resume

Pin or Unpin from a chat menu or the header. Project access follows
the chat. Old drafts open unpinned. Tested pin across a restart,
unpin by keyboard and reading while pinned. See target/pinned.png.
Add new project via the sidebar or Ctrl+O. The native picker chooses a
folder. The webview receives its ID and label. Chats and saved drafts group
beneath it. Show five chats and ten more per click. Search reveals a
collapsed group and any older selected row. Remove project from its menu,
keeping chats in Recents and files on disk. Only the registered ID can select
a project. Read requests under /project/ require approval and use the
Runvil rooted read-only backend with an exact path policy. The desktop
test verifies a single line, refusal, a junction outside the root and
Bashkit isolation. No host paths in requests. Failed reads and denials
appear separately. Standard ListDir offers a recursive tree under /project
with a separate names-only policy. See target/listing.png.
Public text accompanying tool calls now appears
between dimmed groups. Expand one during a turn and it stays open even
after the final answer. See target/timeline.png.
Rust socket tests inject the picker. The desktop test uses a saved folder.
Close even during an incomplete HTTP request. Locally reproduced the
timeout. Loopback connections now get 300 ms after shutdown to drain.
WebView2 closes with a partial request open and verifies the last draft
on relaunch. Unsent first messages persist. Completed exchanges and
attachments stay in memory.
The test redirects RUNVIL_ASSISTANT_DATA_DIR into a temporary profile. The
picker lists saved Runvil roles and recent choices as well as manual entry.
Load models queries just the selected Runvil provider. Escape cancels the
lookup. No inference or model discovery request at startup.
Loaded providers refresh their own context windows and effort levels via
Runvil's verified model descriptors. Other models use local profiles.
Each turn freezes its settings, including follow-ups. Choosing another
model resets the effort. Known nonempty options are reused per connection
until a catalog reload. The server still validates the choice at send time.
Use README.md for existing commands and behaviors. Select up to eight
files. UTF-8 text names must differ, 64 KB combined. PNG and JPEG total
4 MB, sent as inline blocks without filenames or shell copies. Links and
images in model Markdown stay inert. Tests use a local HTTP provider via the Runvil
client. No live provider calls. Shell is the actual linked Runvil Bashkit
plugin. Read comes from the standard plugin. Both use runvil-plugin and the standalone harness-plugin-loader.
No engine or orchestration runner. Each approved call can use the turn's
private runvil-vfs memory files. The approval shows the attachment copy's
virtual path. The desktop test verifies the copy disappears on the next
turn. No host mounts in Shell. Expanding Worked for, Ran
a command, then Shell shows copyable script, output and the reported exit
code. Each decision is scoped to both turn and step. See README.md for commands.
Ctrl+Alt+A jumps to an approval in another chat. Scroll to bottom resumes
following. Use tools/build-portable.ps1 to build and exercise the Windows ZIP from
an isolated directory. Last verified with project pagination.
Check Actions and PR feedback after each commit. Green through dbdc93b.
0edb135 timed out waiting for Windows exit on CI, no server deadline in
the log. 18bc306 checks the listener deadline separately. 3d2b164
timed out waiting for a draft deletion on disk. Retry both older runs
only when newer CI is idle (concurrency cancels). Check 18bc306 and 71a1c58.
A local reader denying delete sharing for 60 ms reproduced stale drafts
on Windows. Atomic replacement now retries for 300 ms total in the
blocking writer. Permanent failures still warn and keep earlier data.
No proof of what held the file on CI.
The real WebView2 test uses a temporary standard
user on disposable GitHub runners, with its own profile. Verify each push.

VibeLight reviewed both outlines at 7c15d22. Next run at 50 commits after
7c15d22 (commit 51), then every 50. The wire protocol now generates TS
declarations and a test checks drift.

## Runvil gaps for the owner

runvil-plugin-std dispatch in pack.rs maps errors for Caller::Model into
ordinary trusted text. An error after reading bytes can be indistinguishable
from the contents of a file. A typed outcome alongside the message would
let the UI mark these failures. The Assistant can already detect a blocked
filesystem read. Never classify arbitrary file text by its wording.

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
- Search a scoped project folder via the Runvil standard plugin.
- Find in chat with Ctrl+F. Quote selected answer text in a follow-up.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
