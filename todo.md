# Runvil Assistant working memory

Read AGENTS.md on resume. Work only in this repo. Use Runvil crates for
inference and plugins. Exclude runvil-engine and runvil-harness. Record
missing capabilities here for the owner.

## Current story

Run cargo vibelight now at offset 50. Use the full index for the
review in ../vibelight/tools/vibelight.md. Then refresh the portable
ZIP and prioritize the next concrete user action. Use the approval
card's existing label in the sidebar and footer. Check Ctrl+Alt+A for
a file request, retaining the unsent draft in the other chat.

## Where to resume

Scroll under the chat title to see the 28px fade from the installed
overlappingThreadFade CSS. Find centers matches in that area. Test
forced colors and returning to top. See target/scroll.png.
Pending approval alerts now name the requested action from the same
label as the review card. Ctrl+Alt+A focuses it without affecting the other
draft. Tested File read approval changing to Command approval.
Thinking uses a visible-only sweep, delayed 600 ms, one second per
three seconds, following thinkingShimmer.default and BWlx in webview.asar.
Test normal and reduced motion in checkTimeline. See target/timeline.png.
Grep searches project files only after approval of the exact pattern,
path and options. Searches allow ignored files and warn accordingly.
The desktop fixture checks a blocked junction, one matching line,
unrelated files and a refusal. See target/grep.png. Shell cannot see it.
Directory listings and searches now also mount the approved subtree.
Sidebar sections use CSS anchors. Tested immediate layout after opening
and resizing to 350 px. Old portable app failed the first-frame assertion.
Glob uses the standard plugin and Scope::Listing under /project. See
target/glob.png. Add to chat quotes rendered text, with grouped removable
selections, retry and preview. No Shell copy. See target/quotes.png.
Ctrl+F and Edit → Find include visible transcript text. See target/find.png.
Sidebar options → Show sections hides Pinned and Projects. Choices and
theme persist in the profile. Ctrl+K still finds hidden chats.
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
Desktop tests redirect RUNVIL_ASSISTANT_DATA_DIR and use a local fixture
through runvil-client. No live provider calls. README.md covers attachment
limits, model discovery, reasoning levels and usage. Shell links the
Runvil Bashkit plugin, Read and ListDir the standard plugin. All use
runvil-plugin and standalone harness-plugin-loader. Each approved call
can use the turn's private runvil-vfs memory files. No host mounts in Shell. Expanding Worked for, Ran
a command, then Shell shows copyable script, output and the reported exit
code. Each decision is scoped to both turn and step. See README.md for commands.
Ctrl+Alt+A jumps to an approval in another chat. Scroll to bottom resumes
following. Use tools/build-portable.ps1 to build and exercise the Windows ZIP from
an isolated directory. Last verified with Glob and the sidebar anchor fix.
Check Actions and PR feedback after every commit. No PR yet. The Windows desktop test runs
under a temporary standard user on CI. The old 0edb135 shutdown test passed on retry.
Check the retry of 3d2b164 (stale draft, now fixed). c2e2aa1 through
d13a3af failed on the narrow submenu, corrected in 17f90ec. Green from
there through 39043c5. Check 3c86645 and the fade.
Actions groups by SHA so adjacent pushes can finish.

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
shortcuts. View switches the saved theme. Use target/chat.png after a local desktop test.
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
- Improve ongoing work and command inspection in the activity timeline.
- Leave GitHub login and other expensive optional integrations until late.

Re-rank after each delivery and remove completed items.
