# Runvil Assistant

On Windows, extract `runvil-assistant-windows.zip` to a folder and
double-click **runvil-assistant.exe**. The app uses the system WebView2
runtime. Keep the executable anywhere you like. Drafts live in the app's
local data directory.

Open the desktop app, type a draft, and start another with **New chat** or
**Ctrl+N**. Select a draft in the sidebar to return to it.
Use **Ctrl+B** or **Ctrl+Shift+S** to toggle the sidebar. Move between
its items with **Ctrl+Alt+Left** and **Ctrl+Alt+Right** or the same
modifiers with **[** and **]**. The shortcuts work with the sidebar closed.
Hold **Alt** for half a second to see numbers on the first nine chats.
Press **Alt+1** through **Alt+9** to jump directly to a chat in sidebar
order. Collapsed groups and chats hidden by **Show more** are skipped.
Click **Search** or press **Ctrl+K** to find a title or draft in this window.
Use the arrow keys and Enter to switch, or Escape to return to the editor.

Use **Edit → Find** or **Ctrl+F** to search visible text in this chat.
Expand a command first to include its output. Use Enter or Shift+Enter
to cycle through matches, including matches in code blocks. Escape returns
to your draft. Find highlights up to 1,000 matches.

Select part of a rendered reply and choose **Add to chat** or press
**Ctrl+1** with the selection toolbar visible. Click the
selection count to review the passages or **×** to remove the group.
You can attach up to eight passages totaling 64 KB. They go to the model
as quoted text when you send a follow-up. Shell cannot access them as
files. You can still inspect the selections on a sent message.
Open **•••** on a chat and choose **Rename**, or use **Ctrl+Alt+R** on
the current chat. Press Enter to save or Escape to cancel. A custom title
is independent of the first line of your draft.

Choose **Pin** in a chat’s menu to keep it at the top of the sidebar.
Press **Ctrl+Alt+P** to pin or unpin the current chat. With another chat's
menu open, **P** pins or unpins that chat and **R** opens Rename.
Click **Pinned** to fold or expand the list. **Unpin** returns the chat
to its project or to Recents. Pinned drafts keep their pins on relaunch.
The filter beside Search opens **Chat sidebar options → Show sections**.
Check or uncheck **Pinned** or **Projects** to change the sidebar. Hidden
chats are still available through **Ctrl+K**.

Collapse Recents, Pinned or a project folder while a chat runs. The
ring moves to its heading. **Needs approval** appears when a tool is
waiting. Press **Ctrl+Alt+A** to reveal the chat and review the request.

A blue dot marks a reply that finished while you were in another chat.
Opening the chat clears it. Use **Mark as unread** to flag a conversation
for later or **Mark as read** to clear it without switching. Press **U**
in the chat menu for the same action. Use **Ctrl+Shift+U** to mark the current
chat unread after a turn ends. These marks last for this session.
When a folder has unread replies, its menu offers **Mark all as read**.
This includes pinned chats and older chats under **Show more**. Replies
that arrive after the menu opens keep their dots.

To group chats under a folder, choose **+** beside **Projects**, use
**File → Open Folder…** or press **Ctrl+O**. Select a folder to start
a draft there. Click the folder to collapse or expand it. Hover or tab
to the compose icon on its right to start another chat under it.
A project starts with five chats visible. **Show more** reveals the next ten.
**Show less** folds the list again. Searching for an older chat and choosing
it reveals its row in the project.
Hover over a folder or tab to its name to preview the number of chats.
The count includes pinned chats and those hidden under **Show more**.
The preview also shows how many are waiting for approval, unread or
active. Press Escape to dismiss it without opening the folder.

Use the pin in the preview or choose **Pin project** from the folder
menu to move the folder and its chats to Pinned. Press **P** in the
folder menu to toggle the pin. **Unpin project** restores its original
position. Project pins survive relaunch and leave individual chat pins alone.

Click the project name in the preview to rename it. From the keyboard,
focus the folder, press **Right** and then **Enter**. Press Enter again
or click away to save. Escape cancels the edit. Choose a unique name
of up to 1,024 UTF-8 bytes. Finish or stop the current turn first so
that the project name on any approval stays consistent. Renaming only
changes the local label. The folder and its files stay where they are.

**New chat** starts outside the project. The app keeps folder paths in
its local draft file. Adding a project sends nothing to a provider.
Choose a folder with a name that can appear in tool approvals. Names
in right-to-left languages work. The app rejects new names containing
control characters or explicit text direction marks. If a previously saved label cannot appear
in an approval, you can still chat, use attachments and share a reviewed
instruction file. Rename the project to restore project file tools on
the next turn. You can also remove the project.

When you send a message, the model gets a brief description of its
workspace for that turn. It knows whether a read-only project is available
under `/project/`, whether Shell starts with temporary text files and
that each tool call requires approval. This description omits the local
path, project name and file list. Removing the project updates the next
request. Previous messages and approved tool results remain in the chat.
An approved **Read**, **Grep** or **SearchProjectFile** can share text
from project files with the model.

Open a project chat and press **Ctrl+Alt+B** or click **Toggle side panel**
to browse **Files**. Expand a folder with **Right** or click it. Open a
file with **Enter** or a click. **Back to Files** restores the expanded
folders. **Escape** closes the tab. Close and reopen Files to refresh.
Browsing stays local. It adds nothing to the prompt and grants no model
access. The tree can show folders with up to 1,000 entries. Names made
entirely of whitespace are unavailable in Files and to project tools.
Spaces inside a name are preserved exactly. The viewer accepts
UTF-8 text up to 1 MiB and formats Markdown up to 64 KiB.

To find a file inside a collapsed folder, type part of its path in
**Filter files**, including spaces. The local search shows up to 12
case-sensitive matches. Press **Enter** to preview the first result or
**Down** to choose another. **Clear file filter** or **Escape** returns
to the expanded folders. Starting an **@** search cancels a pending filter.

While previewing a draft mention, deleting the link closes its preview.
After returning to Files, you can edit that link without closing another
file. Escape returns to the original link if it still exists.

In a project file preview, select **Reveal open file in tree** to clear
the filter, expand the folders leading to the file and focus it. Use
**Back to Files** to keep the filter and return to the results. Neither
action shares the file with the model.

Right-click a file in the tree or focus it and press **Shift+F10**.
**Add to chat** inserts the same link as an **@** mention at the cursor.
You can undo the insertion with **Ctrl+Z**. This leaves the file unopened
and the message unsent. Press **Escape** to dismiss the menu.

To share project instructions, open the root `AGENTS.md` or
`AGENTS.override.md` in Files. Turn off **Rich preview**, check the source,
then open the file menu again and choose **Use for this turn**. Remove
the chip to cancel before sending. The next manual send in this chat
includes the reviewed copy (up to 32 KiB), even if the file has changed
on disk. You can reopen the copy from your sent message. This grants no
tool access. The copy drops out of future model requests, though replies
can quote it. Selecting instructions again requires opening Files.

In a project chat, type **@** and part of a filename, such as `@main`,
`@src/main` or `@release notes`. A space inside a name keeps the picker
open. A space immediately after **@** leaves the text alone. Use the
arrows to highlight a file, then press Tab or Enter to insert it and
keep typing. You can also click a file. Escape keeps the typed text and
dismisses the picker until you type another **@**.
The draft shows a Markdown link using a virtual path,
such as `[main.rs](/project/src/main.rs)`. In a recent WebView2, click
the underlined filename or press **Shift+Tab** from the composer and
**Enter** to preview it before sending. The Markdown stays editable.
Adding or removing other references before the open file leaves its
preview in place. Older WebViews keep plain Markdown. After sending, hover over the
filename or focus it with Tab to see the full virtual path. Click or press
Enter to preview the current file in **Files**. Escape returns to the
filename. Opening a preview leaves any model read approval unanswered.
Right-click a sent filename or press **Shift+F10** to choose **Open file**
or **Copy path**. Copying gives you the virtual path, such as
`/project/src/main.rs`, without opening the file or sharing its contents.
Removing the project disables its file buttons. Copy message and prompt
history keep the original Markdown.

For a known virtual path, paste it into **Filter files** or enter
`@/project/docs/release notes.md`. This looks up the filename or prefix
inside that folder only, even if other folders have many matches. You can
search a path even when the folder is too large to expand in Files.

Other text uses Runvil’s **Glob** plugin and returns up to 12 results
from the first 15,000 bytes of matches. Both lookups are case-sensitive
and only list names.
Only the link in your draft goes to the model when you send the
message. To share file contents, review the model's **Read** request.

To remove a project, right-click the folder or open its **•••** menu and
choose **Remove project**. Finish any running turn first. **Remove** moves
unpinned chats to **Recents**, keeps pins and ends access to the folder.
Files stay on disk. A message still waiting to start in a removed project
is rejected before inference. Reopen the folder to send it there.
Previous messages and tool results remain in their chats. The app still
saves only unsent first messages across launches.

To delete a chat, open **•••** or right-click its title and choose **Delete**.
**Ctrl+Shift+Delete** opens the confirmation for the current chat.
Before confirming, cancel or press Escape to keep it. Finish or stop the
running request first. Once confirmed, deletion removes the chat and its
saved draft together. Other drafts with identical titles or text stay put.
It cannot recall anything already sent to a provider.

If the confirmation reply is lost, the chat stays visible and read-only.
Closing the warning doesn't cancel the deletion. Reconnect or retry
**Delete** for that chat. You can keep editing other chats in the meantime.
Confirmation means the app removed the chat in memory. A crash before
the next disk write can still leave a draft on disk.

Reloading the window keeps the selected project even before you type a
first message. The window remembers only its project ID. A restored turn
or selected draft takes priority. **New chat** outside a project clears
the selection. Tool access still requires approval.

Unsent new chats reopen with the app. The local draft file holds the text,
model names, a stable ID for each draft and which draft was selected.
Clear the text to remove a saved draft. File attachments, completed chats
and follow-up drafts stay in memory. Opening older drafts adds IDs on
the next save. Older builds cannot load those upgraded files. They keep
edits in memory and leave the file intact.
If the app cannot locate or open its data folder, or it cannot read
the saved drafts, the composer warns that edits will stay in this window.
You can still chat. Copy any drafts you need before closing. Adding projects
is disabled until storage is available. Relaunch after restoring access.
The app leaves unreadable files untouched. If Windows briefly blocks replacement,
the app retries for up to 300 ms. If saving still fails, keep the window
open. The next edit retries with your latest text. The warning clears
after the app successfully replaces the draft file. If you must close
while this warning is visible, copy any new text first. A failed final save
can leave older drafts on disk, including ones you just deleted.

Launchers can set `RUNVIL_ASSISTANT_DATA_DIR` to an absolute folder to
keep drafts and project registrations separate. Leave the variable unset
to use the normal profile. An empty or relative override leaves storage
unavailable for that window. Correct the path and relaunch to save drafts.

## Chat

Use the top arrows to move between chats. Click **Recents** to fold or
expand the sidebar list. The title above a conversation opens its Rename,
Pin or Unpin, and Delete menu. A small spinner marks the chat currently in progress.

Choose **View** to switch between the dark and light themes. The local
profile keeps your theme and sidebar section choices even if you have
no drafts. **Help → Keyboard Shortcuts** or **Ctrl+/** lists common actions.
Press Alt with F, E, V or H to open a menu and use the arrows to navigate.
On Windows the top bar also moves, minimizes, maximizes and closes the
window. These controls remain available while the chat reconnects.

Runvil Assistant reads your Runvil default model and provider settings. To
override the model for a chat, click the model name below the message
or press **Ctrl+Shift+M**. Use Escape to cancel without changing your
selection in the draft. Finish or stop a reply before switching models
in that chat.

Press **Alt+M** for up to three recent choices in this window. Completed
turns come first, including the reasoning level each used. The menu fills
any remaining space with the current model and other known choices. Press
**1**, **2** or **3**, click a row or use the arrow keys and Enter.
Escape leaves the draft and model unchanged. A catalog refresh clears
unconfirmed reasoning levels from this menu.

You can also type `/model` in the message. Type a space and part of
a name or reasoning level to filter the choices. The menu shows up to 30
matches from recent choices, saved models and provider lists you’ve
already loaded. Narrow the search by typing more.
Click a result or use the arrows and Enter. Only the command up to the
caret disappears. Your other text and attachments stay in place.
Escape leaves the command as ordinary text.

Choose a saved or recent model, or enter a Runvil selector such as
`openrouter/vendor/model`. For a configured provider, **Load models**
requests its catalog. Filter by name and use the arrow keys and Enter to
select a model. Escape closes the picker and cancels a pending lookup.
Opening the picker makes no provider request. If listing fails, you can
still enter a model manually. Configure credentials in Runvil.

Choose **MCP** in the composer to see enabled servers from your local
Runvil settings. Opening the menu makes no server connection. If the list
is empty, add or enable a server in Runvil, then reopen the menu. If Runvil
cannot resolve an entry's configuration, the menu shows **Check settings
in Runvil** and skips it during keyboard navigation. Fix the settings
and reopen the menu to check again. Selectable entries can still fail to
connect. Pick one server for the next message, or remove the chip to cancel.
Sending may start a configured local process or contact a remote endpoint. The
model receives the selected server's tool descriptions and schemas.
Queued follow-ups and later turns do not inherit this selection.

Select the same server again in this chat to reuse its catalog. Even
after **Stop**, each call still needs its own approval. Runvil checks
the server settings again on selection and before dispatch. A change
invalidates the old route. If a settings lookup fails, only the chat
that tried to connect loses its catalog. Other chats can keep using
theirs once Runvil verifies the same settings. After a transport failure,
select the server again to refresh its tools in this chat. Check what
happened before repeating a call. A refresh never repeats it for you.
For a fresh catalog without a failure, start a new chat.

Completed MCP calls appear under **Used … integration** with the server
name you selected, alongside counts of completed local actions. Expand
the row to see calls in order. Failed and declined calls stay separate.

The model receives the original tool name with its description, even
when the provider requires an alias. You can request a specific tool by
name and check that same name before you approve it. Repeated spaces in
a server or tool name appear as `\u0020` for each space. Literal backslashes
are escaped too, so you can tell the names apart in the picker, approval,
activity history and copied Markdown. The server receives the original name.

Each proposed call shows the server, original tool name and JSON arguments.
Invisible formatting controls such as zero-width spaces appear as JSON
escapes in keys and values. Names containing these controls are rejected.
If the formatted arguments exceed 64 KiB, the call is blocked before
approval. Runvil tells you and the model to use smaller arguments.
A revised call still needs approval.
Choose **Deny** to skip it or **Allow once** to send those arguments and
return the result to the model. Runvil Assistant grants the server no
access to the chat's virtual files. A local server still runs with its own
permissions. Stop and timeouts cannot undo external actions. Check what
happened before trying again. The current client accepts up to 64 tools
and 64 KiB of tool definitions. With a larger catalog, discovery can
contact the server, but no model request or tool call goes out. Review
the restored draft and send again without MCP, or choose another server.

If the server rejects the arguments, you and the model see guidance to
check the parameters and the previous outcome. The server's private error
details stay out of the transcript. A corrected call needs a new approval.

The model list shows context limits when Runvil reports them. Loading a
provider refreshes its model details for this app session. Runvil applies
the selected deployment's limits and reasoning levels to the next turn.
Reconnecting preserves the last completed listing and **Alt+M** choices
without another provider request. Restarting the app clears discovery.
Other models continue to use their local profiles.

The **Reasoning effort** selector appears next to the model when Runvil
confirms a level works with tools. If a catalog lists levels without
confirming thinking support, the app keeps **Default** and hides those
choices. **Default** uses the
provider's setting when it supports tools. If the selected model requires
thinking off for tools and can switch it off, the app requests that mode
for the whole turn. It checks compatibility before starting MCP. An explicit
effort choice is never silently replaced.

Switching back to a model immediately restores
its known options. After reconnecting or successfully loading a catalog,
the app rechecks your saved choice. While it is unconfirmed, **Send** and
**Resume** stay disabled. Your message, files and queued follow-ups stay
in place. You can still stop an active turn. If the level is unavailable,
choose **Default** or another listed level. A failed catalog refresh
keeps the previous options.
A selection applies to each request in the turn,
including tool follow-ups. Switching models resets the override.

You can continue ordinary text and tool exchanges on a different model.
If a provider returns private data needed to resume the exchange, the
app keeps that chat on its original Runvil server and model ID. Sending
with another ID restores your draft before inference or MCP discovery.
Switch back to continue, or start a new chat. If a server is repointed
to a different endpoint under the same ID, start a new chat yourself.

Press **Enter** to send or **Shift+Enter** for a new line. The button becomes
**Stop** while a reply streams. Press **Escape** to stop a reply in the
current chat. Escape dismisses an open menu, dialog or Find first.
While a tool is waiting for approval, use **Stop** to cancel the turn.

If you see **Incomplete**, the model stopped
early. The next message still includes the visible reply. You can ask
the model to continue. A failed or canceled turn stays out of follow-ups.
If the chat reaches the model’s context limit, shorten the request,
remove attachments or select a model with a larger context window.
You can also start a new chat. Assistant keeps the current chat intact.
A rejected credential, a temporary rate limit and an exhausted quota
each show different guidance. The app keeps provider error bodies out
of the chat.

Retrying starts a new turn with fresh approvals and may use the provider
again. Stopping cannot undo provider usage. On a failure or cancellation
the app restores your prompt if you haven't started another one. Your
accepted steering messages follow the original prompt in that draft.
Review the combined text before sending. A lost connection can leave
the outcome uncertain. After a working local connection
drops, the app tries to reconnect up to three times. The retry count
resets after 30 seconds of stability or new turn progress. A handshake
or replay of the same preview alone won't reset it. You can keep typing or
press **Reconnect** to try immediately. If the window opens but cannot
connect or the retries run out, use **Reconnect**. If the app reports
that it could not open, dismiss the message and launch it again.
Reconnecting never resends a prompt or repeats a tool decision.
If the connection drops when you press **Stop**, the app checks the
missed events first. It retries Stop once if the same turn is still
running. If the retry also loses connection, you can press **Stop**
again after reconnecting.

If the connection drops, the current turn keeps running in the app.
Reconnect to catch up on missed output or see the same unanswered approval.
If a click never reached the server, the original question returns. Check
the command and choose again. Once the harness dispatches an approved
tool, reconnecting shows the running call with its original arguments.
The approval buttons stay gone and reconnecting never repeats the call.
**Stop** cancels the turn. It cannot undo an external action.
Queued messages stay paused and edits made offline stay in the composer.
The server checks both the chat and turn before returning activity,
stopping work or applying an approval. Switching chats cannot redirect
a late approval or Stop to another turn. The server keeps
the latest turn in memory until the next request, deletion or app shutdown.

If the webview reloads while a turn is pending, it can recover that turn
from the running app. The window keeps only two random IDs in session
storage for this purpose. If the window reloads just after **Stop**, the
same IDs mark the pending cancellation. After catching up, the app tries
Stop once more only if that turn is still running and the marker can be
cleared. With read-only storage, press Stop again to cancel manually.
The server supplies the original prompt, submitted
copies and activity. You can inspect earlier commands and answer the current
approval or press **Stop**. A reply completed during the reload also returns.
The model keeps the same chat history for follow-ups. If you start typing
while the turn is running, the app also keeps up to 64 KiB of unsent text
in memory for that turn. Reload restores the last text received by the app
without sending it to the model. **Stop** keeps the draft in the composer.

The same reload restores up to eight queued text messages in order, paused
and separate from your draft. An unfinished edit restores the last saved
version of that row. A steering request stays locked until the turn uses it
or ends. After the turn ends, check the answer and choose **Resume**.
When a queued message starts, the app saves the remaining text rows and
your unsent draft in the same step. Sending a separate message while
the queue is paused preserves those rows too. Only the submitted message
goes to the model. If the combined message and recovery data are too large,
the queue stays paused so you can shorten the draft or remove an attachment.
Once the reloaded window rejoins the turn, delayed saves from the old
connection cannot overwrite your draft or restore a removed message.

The reloaded page shows only the recovered turn. Earlier transcript rows,
unsent attachments and quotes, entire queued messages containing either,
and edits that never reached the app are lost. Closing the app ends the
session.

Use **+**, drop files on the chat, or paste files into the composer.
Select up to eight files together or in batches. Text files must use UTF-8,
have distinct names and total at most 1 MB. PNG and JPEG images can
total up to 4 MB. Paste a screenshot to see its thumbnail before sending.
Click a thumbnail or press Enter on it to see the whole image. Use the
left and right arrows to step through images in the same draft or message.
Escape returns to the thumbnail.

Right-click a thumbnail or the image in the preview and choose **Copy image**.
On a focused thumbnail press **Shift+F10** to open the menu with the keyboard.
Copying puts a full-size PNG on the clipboard, even for JPEGs and zoomed
previews. It leaves the draft and any sent message unchanged.

Choose **Zoom** at the top of the preview. Select a percentage to read
small details, or **Zoom to fit** to see the whole screenshot. At 100%,
one image pixel takes up one CSS pixel, up to a limit of five times the
fitted size. Drag a zoomed image or use the arrow keys while it has focus
to pan. Use the side buttons to change images. Each image opens at Fit.

In a preview, **Ctrl+wheel** zooms around the pointer. Scroll without Ctrl
to pan a magnified image. **Ctrl++** and **Ctrl+-** step through zoom levels,
including Fit. **Ctrl+0** returns to Fit from any level.

Click an attached text file in the composer or a sent message to open
its original text on the right. In a narrow window the preview fills the
chat area. Choose **Close tab**, or press **Ctrl+W** or **Ctrl+F4** while
the file has focus. These shortcuts work with Find open and return you to
the attachment. **Escape** closes Find first, then the preview.
The viewer uses the local copy. It never reads the file again or sends
its contents to a provider. Changes made later by Shell affect only the
temporary workspace for that turn.

With a file open, choose **Toggle side panel** in the conversation header
or press **Ctrl+Alt+B** to hide it and return at the same reading position.
On narrow screens, use the shortcut to get back to the chat. Closing the
tab or removing the attachment clears the preview.

Use **Ctrl+Shift+T** to reopen the most recently closed file in this chat.
Repeat to move back through up to 25 closures. A removed attachment is
skipped even if you add a different file with the same name.

In **File viewer options**, choose **Word wrap** to fit long lines in
the panel. Choose **Copy file contents** to copy the original text,
including its original line breaks. If copying fails, the file stays
open so you can try again.

Open a unified `.diff` or `.patch` from Files or an attachment to compare
removed and added lines with their original and new line numbers.
Click a file header to fold or expand its changes. With the header
focused, press Enter or Space. Alt-click a header to fold or expand all
files together. Find searches the visible changes. Copy still includes
the full patch.
This preview displays text only. Opening it does not read the paths in
the patch or apply any changes. Unsupported, incomplete or oversized
patches open as plain text. The viewer formats up to 10,000 lines.

Markdown files and supported patches up to 64 KiB open with formatting.
Toggle **Rich preview**
under **File viewer options** to see the source or the formatted document.
This choice applies to other supported files in the same chat for this
session. HTML appears as text and the preview loads no external images.
**Copy file contents** always copies the source. Larger documents open as
plain text.

Click the source text and press **Ctrl+L** to go to a line. Type a number
to preview it, then press **Enter** to stay there or **Escape** to return.
Use `-1` for the last line. Wrapped lines count once. For Markdown or a
diff, turn off **Rich preview** first. Navigation stays local.

With the file viewer focused, press **Ctrl+F** or choose **Edit → Find**.
Search the displayed text, including phrases spanning bold or italic words.
Use **Enter**, **F3** or **↓** for the next match. **Shift+Enter**,
**Shift+F3** or **↑** goes back. Escape closes Find and returns to the file.
The chat keeps its own search. Switching files or changing the preview
mode clears the file search.

Use **Match case** (**Aa**) or **Whole word** (underlined **ab**) to
narrow a file search. With both on, `cat` matches `(cat)` and skips
`Cat`, `cat_id` and `catch`. Punctuation such as the plus signs in
`C++` is literal. Opening another file resets both filters.

To start a draft from a project file, open **Files** before typing a
message. Select a passage and choose **Add to chat** or press **Ctrl+1**.
This also works with attached files. A comment stays open if you click
back into the same file. Switching files or chats discards it.
Press **Enter** to attach it, **Shift+Enter** for a line break,
or **Escape** to cancel. The selection includes the filename and, in
source view, the line numbers. Review it in the composer before sending.
The original attachment keeps its sharing setting. To send only your
selection, remove the file from the draft after adding the passage.

If a batch fails, the earlier selections stay in place. Use **×** to remove one.

Use **Ctrl+V** or **Edit → Paste** with 5,000 characters or more to attach the text as
**Pasted text.txt**. Click the preview line to read the full paste
before or after sending. Add a message to send it. **Show in text field**
inserts the full text at the caret or replaces your selection. If the
attachment would exceed the file count or byte limit, the paste goes
straight into the text field. Text in a first-message draft can be saved
locally. Attached text stays in memory until you send or remove it.

Text files and pasted text share a 64 KB prompt allowance. A file that
would exceed it gets an **On request** label. Sending shares that file’s
name, size and temporary path with the model. For example, it can request
line 2 of `/large.txt` with **Read**. Review the path and range before
approving. To locate a section, the model can also request **Grep**
on one named text attachment. Review the temporary path, search pattern
and context options. Matching lines and surrounding text can be shared.
The search sees the current copy, including edits made by approved shell
commands. A project folder and an attachment named `project` share
`/project`, so Assistant refuses a content search at that ambiguous path.
Use **Read** at `/project` for the attachment or search a narrower project
path such as `/project/src`. Other attachments remain searchable. Outside
a project chat the name `project` works like any other file name.
**Shell** can read all copies, and its output goes to the model. Removing another file leaves the **On request** label in place.
Files without this label send their full text with your prompt.

For screenshots choose a vision model. Sending includes selected images as
Runvil image blocks. Image filenames
stay in the window. The provider may reject images on unsupported models.

Hover over your message or tab to **Copy message** for the original prompt,
including line breaks. Attached files are excluded.

Completed answers support Markdown, including tables and fenced code.
Hover over an answer or focus its actions with Tab. **Copy** preserves
the whole answer's Markdown. **Copy code** takes just one code block.
Press **Ctrl+Shift+;** to copy the last code block from a finished reply
in the current chat, even if a later reply contains only prose. The
shortcut preserves your draft selection. It leaves the clipboard alone
when the chat has no code blocks.
Use **Enable word wrap** to read long lines. Links and images appear as text.

After a turn ends, open the chat menu and choose **Copy as Markdown**
or press **M** in that menu. Right-click another chat to copy it without
switching. The copy includes sent messages, quoted passages, attachment
names, public progress, tool commands and final answers. It omits unsent
drafts, attachment bodies and raw tool results. Review the text before
sharing it, since commands and answers may include sensitive information.

Only one turn runs at a time. While a reply is running, type a follow-up in
that chat and choose **Queue** or press **Ctrl+Enter**. You can queue up to
eight messages with their own attachments and selected passages. To read
clipped text, hover over the message, click it or focus it and press **Enter**.
Press **Esc** to close the preview. Remove a waiting message with its **×**.
To change the order, drag a message by its six dots or open **…** and
choose **Move up** or **Move down**. With the handle focused, press
**Space**, move with the up and down arrows, then press **Space** to drop
or **Esc** to cancel. Until you drop, the original order still applies.
Files and passages move with the message. Each starts after the previous
reply finishes, even if you switch chats. You can keep drafting in either chat.

Use **Steer** on a queued text message to redirect the current turn. It
takes effect after the current model response and any tool replies. You
still decide each approval separately. The instruction appears in the
conversation once the turn uses it. If the turn ends first, the message
stays in the paused queue. You can steer up to eight times per turn.
If a connection drops before the app accepts **Steer**, the row becomes
editable again on reconnect. The app won't retry it automatically. A late
confirmation removes only the exact message used, keeping any edits you
saved and other rows with the same text.
Messages containing attachments or selected passages need a new turn.

Choose **… → Edit message** to take a waiting message out of the queue
and put it in the composer. Other queued messages can still run. Use
**Queue** or **Enter** to put the revision back beside its neighbors.
To undo the edit, use **Ctrl+Z** until the original text is back, then
press **Ctrl+Z** once more. Both actions restore your previous draft,
including its files, selection and passages. If the chat is now idle,
choose **Resume** when you're ready.

A selected MCP server or project instruction file stays with your manual
draft. Editing a queued message temporarily hides those selections.
If you stop a resumed message, its text won't overwrite a draft that
contains only a server or instruction file.

In an empty composer, press **↑** to edit the last message still waiting.
If nothing is queued, **↑** cycles through the last 20 prompts sent in
this chat. Press **↓** to move toward newer prompts and back to an empty
composer. Recalled text leaves the current files and passages in place.
Typing ends history navigation. The history stays in this window.

Stop, a provider error, an incomplete answer or a disconnect pauses the
remaining messages. Choose **Resume** to continue with the model selected in
that chat. Check the last answer first. A lost connection can leave the last
request’s outcome uncertain. Reconnecting never sends waiting messages.
Only a pending turn can recover its text queue on reload. Relaunching the
app clears the queue and never starts a model request.

Scroll up to read an earlier message while the reply continues. The down
arrow above the composer returns to the latest message and resumes following
the reply. Switching chats preserves your reading position.

In a wide chat with at least four sent messages, a column of small marks
appears to the left of the conversation. Hover over a mark or focus it
with Tab to preview the question and reply. Click it or press Enter to
return to that question. Drag along the marks to move through several
questions and release to stay there. Escape dismisses the preview. Narrow windows
hide the marks to leave room for the conversation. At any width, press
**Alt+↑** or **Alt+↓** to move between your messages while drafting.
Partway through a long answer, **Alt+↑** first returns to its question.

Choose **Bookmark turn** in the preview to add a dot beside its mark.
From the keyboard, focus a mark, press **Right** to reach the bookmark
button and press **Enter** to toggle it. **Escape** returns to the mark.
Bookmarks stay with the chat until you delete it or close the app.

Hover over the small ring next to the model or focus it with Tab to check
context usage. It appears when Runvil knows the selected model's context
limit and the provider reports token counts. Each model response updates
the ring, including while you review a tool call. It shows the latest
request's prompt and completion. Repeated prompts aren't added together.
Reconnecting preserves this measurement. Stopping a turn or receiving an
error restores the last completed turn's usage.

When the deployment has a known input limit, Runvil estimates whether
the chat and your message fit before sending them. If the estimate is
too high, the app skips the selected MCP server and inference. Shorten
the message, remove a file or choose a larger model. Your draft and
earlier conversation stay available. Select the server again if needed.
The estimate covers messages, including reviewed project instructions.
Tool definitions and images can make the provider's count differ.

The same check runs before a follow-up with tool results or steering.
If it fails, check the activity before retrying. Tools may already
have run. Unsent steering stays in the paused queue.

## Inspect a tool call

After the first second, **Working for …** shows the time since you sent
the message. The clock includes approval waits and time in other chats.
While a tool needs a decision or is running, its status takes priority.
Returning to the chat or reloading the turn brings the clock up to date.

While a turn is running, each public update appears above the tools it
introduced. Select a dimmed count to inspect its calls in order. A mixed
group might say **Ran 2 commands, read a file**. An open result stays open
when the answer arrives. Reopen the timeline with **Worked for …**.
The duration includes time spent waiting for approvals. It stops when
the reply finishes, even if you reconnect or reload much later.
Only public model text and actual tool activity appear here.

Select **Ran 2 commands** to see individual commands. A successful command
that ran for at least one second shows elapsed time in whole seconds,
excluding the approval wait. Expand a command to see **Shell**, its
working directory and time limit, the end of its output and the exit code.
In history, commands that take more than two lines fold to a preview.
Click the preview or focus it and press Enter or Space to reveal all
lines. **Copy command** always takes the full command. The approval
card shows the complete command before you decide.
Scroll up inside the output to see earlier lines. **Copy output** takes the
entire result shown by Assistant, in its original order. Results from
**Read** and searches open at the beginning.

For large results, Assistant sends the beginning and end to the model,
with the number of omitted bytes between them. You can still inspect and
copy everything the plugin returned. If you need something in the middle,
ask for a narrower line range or a search. The shorter version stays in
the model's history. Its size depends on the model's input allowance,
recent usage and how many tools it requested at once. When the allowance
is unknown, Assistant limits each result to 10,000 bytes.

After approval, local tools have 30 seconds to get a result. That includes
waiting for an earlier tool in the same chat to release its files. If you
see **Tool timed out before it could start**, the request won't run later.
An earlier file operation may still be finishing after **Stop**.

When a model requests **Shell**, review the command, its working directory
and the time limit. Runvil Bashkit allows up to 30 seconds. A model can
request less using a positive whole number of milliseconds. A zero or
invalid limit blocks the request before approval. Expand the command
in history to check the same limit. **Command failed** includes timeouts
and syntax errors. A rejected script gets a correction so the model can
try a new command. Text printed by a command cannot trigger that error.
A command may already have changed temporary files before the timeout.
Inspect those files before retrying. A command that finished with a
nonzero exit code still counts as a command that ran. Its nested summary
shows **Command failed**. Expand it to see the output and exit code.
If Bashkit drops part of an output stream, its warning appears after the
remaining text. Assistant preserves the warning and exit code even in a
shorter excerpt sent back to the model.
If you're in another chat, the composer and sidebar tooltip identify
the pending request, such as **File read approval** or **Command approval**.
Click the approval notice or press **Ctrl+Alt+A** to focus the review.
Your draft stays in its chat and the request still needs your decision.
In a narrow window this hides the Files overlay. **Ctrl+Alt+B** brings
back the same preview. Side-by-side previews can stay open.
An unanswered review expires after five minutes. A decision processed
after that deadline cannot start the tool.
Check earlier results before asking again.
**Allow once** applies to that request. **Deny** returns the refusal to the
model. On a Shell request, open **Approval options** next to **Allow once**
and choose **Allow commands for this turn** to approve this and subsequent
Shell commands, including different commands. They can read and modify all
temporary text copies and send results to the model. They cannot access
host folders. Each command still goes through validation and appears in
activity. Read, search and MCP calls still ask separately.

For a project **Read**, open **Approval options** and choose **Allow
reads of this file for this turn**. Later Reads can send any range or
the whole file at that exact path without asking again. The file may
have changed since your first approval. Other paths, attachments,
searches and commands get no permission from this choice.
Expand a later Read to see **Allowed for this turn**.

In activity, click a successful project **Read** path to open the current
file in Files. This preview stays local. Expand the Read row separately
to see the original result, even if the file has changed or disappeared.

The permission survives a reconnect or window reload. **Stop** ends the
turn, including the grant and any outstanding approval. The next message
starts with no grant, even when queued or sent in the same chat.
Expand **Stopped** to see completed results and public updates. If a tool
was still running, a missing result leaves its outcome uncertain.
For a dispatched MCP call without a result, **Outcome unknown** stays
visible after Stop and reload. Expand it to inspect the reviewed arguments.
Check the server before retrying. Reconnecting never repeats the action.

Expand **Tool request blocked** to see why a request failed validation.
It didn't run. The model can correct it within the same turn.

The assistant asks the model to finish without more tools after 64 attempts,
12 tool errors or 4 MiB of tool output and intermediate public text, whichever
comes first. Blocked requests, denials and failed dispatches count as errors.
A completed command with a nonzero exit code still returns a normal result.
The full output counts even when only an excerpt enters the model's history.
The result that crossed the threshold is kept. If more calls remain in that
batch, one notice identifies the skipped work and the model receives a
separate error for each skipped call. Steering preserves these limits.
A new turn gets a fresh budget.

**ListDir**, **Glob** and **Grep** require an explicit search location.
Assistant blocks unsupported arguments and wrong option types before
asking you to review the search. Runvil checks patterns and file types
when the approved search runs.

Assistant blocks commands and paths with explicit text direction controls
before displaying an approval. A script can use ordinary multilingual text,
tabs and line breaks. Other control characters, such as a lone carriage
return, block the command. If a text attachment has these controls in its
name, rename it and attach it again.

Ask “What files are in this project?” to let the model request **ListDir**.
Its approval shows the directory, whether subfolders are included and
any exclusion patterns. Each quoted entry is one pattern. For example,
`["*.csv","*.txt"]` excludes both kinds of files, while `["*.csv, *.txt"]`
uses a single pattern containing a comma. Empty patterns are blocked before
approval. Allowing a listing shares names with the model.
The Files panel, **@** picker and project tools skip `.git` in any
letter case, links and names that cannot be displayed safely. Files
such as `.gitignore` and folders such as `.github` are still available.
Expand **Listed files** to inspect the result. A listing gives no
permission to read the files.

Approval cards and activity show repeated spaces and invisible formatting
characters in paths as JSON escapes. Opening a completed Read still uses
its original path. Copied Markdown includes the scope of each search.

**ListDir** and **Glob** accept the trailing slash shown in directory
listings. For example, `/project/My Folder/` and `/project/My Folder`
both ask you to approve the same folder. File reads still need a file path.

To narrow the results, ask “Which Rust files are under src?” A **Glob**
approval shows a pattern such as `*.rs` and a directory such as
`/project/src`. The plugin searches names in that directory and below it.
Only matching paths go back to the model. Expand **Searched files** to see them.

In a project chat, mention a long document with **@** and ask for passages
about a topic. If the model requests **SearchProjectFile**, review the
project, file path and search terms. **Allow once** lets Runvil read that
one UTF-8 file (up to 1 MiB) and rank its passages locally. The search
uses the file on disk at the time of approval. Up to three passages of
900 characters each can go to the model, including surrounding text.
This can include the entire text of a short file. Expand **Searched files**
to check the returned passages and character positions. **Deny** sends
no passages.

For a large attachment, try “Find the passages about migration in notes.txt”.
The model can request **SearchAttachment**. Check the file and search
terms before choosing **Allow once**. Runvil’s RAG plugin ranks passages
by keyword (BM25) in a chat-local index containing only that copy. It needs no
embedding model or remote search service. Up to three passages of 900
characters each, including nearby text, can go to the model. A short file
may fit in a single passage. **Deny** shares no passages. Under
**Searched files**, expand **SearchAttachment** to inspect what was sent
with its character positions. Each search uses the current temporary copy,
including any earlier approved Shell edits. For exact matches use **Grep**.
If the temporary copy is missing, check whether a command moved it.
Passage search needs UTF-8 text without NUL bytes. For text over 1 MiB,
try **Grep** or ask for **Read** with a line range instead.

To find a definition, ask “Find render in the Rust files under src”.
Each **Grep** entry in activity and **Copy as Markdown** shows the
query and its virtual path so you can distinguish searches across files.
**Grep** searches contents and needs its own approval. Check the project,
path, search pattern and options. A directory search includes subfolders
and files ignored by Git. Results can include file names, matching lines,
and context lines. Approving this search gives Shell no project access.
Use `glob` and `type` filters on a project folder. Files must match
every supplied filter. For a single file or an attachment, omit both
filters. A filtered request for a named file cannot read its contents.
If Grep reports that it did not search any files, check the pattern and
filters. To find plain text such as `[WARN`, use `literal=true`. You can
review the corrected request before any file contents are searched.
For a pattern spanning lines, use `multiline=true`. Approval, history and
Markdown copies show the pattern as a quoted JSON string so you can tell
a line break (`\n` or `\r\n`) from a literal backslash followed by n (`\\n`).
The search receives the original pattern. Counts refer to lines touched.
Files over 16 MiB are skipped. Expand **Searched files** to check the
file count and size notice. A file skipped for size may still contain
a match. Ask for a smaller file or a specific range with **Read**.
If the requested path is unavailable, check the subfolder or ask for
a listing of its parent. Reopen the project only if the project folder
itself is unavailable.

In a project chat, try “Read line two of note.txt”. For a request such as
`/project/note.txt`, check the project name, virtual path and line range.
**Allow once** lets Runvil's standard **Read** plugin read that file and send
the result to the model. A line limit must be a positive integer. An offset
of 0 starts at the first line, and a negative offset counts from the end.
Unknown Read arguments, invalid ranges and project paths containing a
`.git` component are blocked before approval. After approval the app checks
that the named path resolves to that regular file. If the path goes through
a link to another location, ask for the file by its own project path.
The app uses a read-only Runvil filesystem scoped to this call and file.

A whole-file read over 16 MiB fails without sending file contents to the
model. For a large text file, retry with a specific offset and line limit.
That range needs its own approval unless you already allowed reads of
this file for this turn. Runvil may scan the entire file locally
to find the lines. PDFs have to fit in full before conversion, even for
a line range. Use a smaller PDF or a text excerpt.

**Deny** returns a refusal. Blocked filesystem reads
stay separate from completed reads. A plugin message after a successful
disk read can still describe a problem such as an out-of-range offset.

For temporary files, the linked Runvil Bashkit and standard plugins share an
in-memory filesystem for that turn. The **Read** approval
shows the path plus any requested line offset and limit. Read can open
only the exact file shown. A path such as `/notes/../other.txt` is
blocked before review. A new request can use the direct path
`/other.txt` and ask for its own approval. Under **Worked
for …**, open **Read a file** to inspect the call and its output. Declined
reads return a refusal to the model.
Files can pass between commands in one turn. They disappear at the end.
Shell has no project mount or network access. Each attached text file
gets its own copy at `/filename`. The approval card shows all virtual paths.
Images are outside the shell filesystem.
Commands can edit the copies. The originals stay untouched.

Open **Worked for …**, then **Ran a command** and the **Shell** row to see
the script, result and exit code. Hover over a line or use Tab to reach
**Copy command** and **Copy output**. The plugin combines standard output
and error, adding a final newline when needed. Denials appear separately.
Closing a disclosure doesn't change anything that ran. A timed-out
command may have changed the turn's private files. Check them before
repeating a command in the same turn.

## Plugin lifetime

Runvil Host installs the local file, shell and passage plugins in one
process-wide `PluginSet` on first use. Each live chat owns a `PluginRun`
and keeps its open Packs across turns, reconnects and Stop. The passage
Pack opens on the first approved search. Deleting the chat or shutting
down releases its run once pending work finishes.

Every turn gets fresh temporary files, project permissions, tool offers
and approval decisions. The local **@** picker shares a separate listing
handler and gets a new folder grant for each lookup. Passage searches
clear the chat's index after use and before reuse after cancellation.
Runvil's cumulative index limits apply across searches in the chat.

MCP loads only configurations explicitly selected by the user. Chats
using the same settings may share a transport. Each chat keeps its own
run for the last selected server. Selecting a different server replaces
it. A connection can stay open between turns, even when the model has
no MCP tools. The last live reference releases the transport.

If you press **Stop** while Runvil checks a server's settings, the next
selection waits for that local check to finish. Its result cannot replace
an active connection after cancellation. Other connected servers can
still handle calls.

## Build on Windows

Install stable Rust with the MSVC toolchain, Visual Studio C++ build tools,
WebView2 and Node.js 24. From the repository root run

```powershell
npm ci --prefix ui --ignore-scripts
cargo run --locked
```

Cargo builds and embeds the TypeScript UI. The executable starts its own
loopback server and opens a Tauri window. Run `cargo build --locked --release`
to produce `target/release/runvil-assistant.exe`. Node.js is only needed to build.

For a portable build, run `.\tools\build-portable.ps1` after installing
the UI dependencies. It creates `target/runvil-assistant-windows.zip`,
extracts the single executable into an isolated directory, verifies that
it uses the Windows GUI subsystem and runs every desktop scenario. Use the ZIP
after the script reports that verification passed.

## Where UI behavior lives

`ui/src/app.ts` connects the window, active chat and feature modules. For
example, clicking Send and pressing Enter use the same decisions in
`composer-actions.ts`. The editor and file controls apply those decisions.
When Delete is unconfirmed you can still preview an attachment, but
you cannot remove it or move pasted text into the locked draft.

`turn-controller.ts` submits and reconnects a turn. `pending-turn.ts`
renders it. `draft-storage.ts` projects unsent chats to disk using chat
state. `follow-ups.ts` owns queued edits, ordering and steering. The queue
view renders rows and `follow-up-sync.ts` sends recoverable text to Rust.

## Check a change

```powershell
npm run check --prefix ui
npm run test:unit --prefix ui
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets --all-features -- -D warnings
cargo test --locked --workspace --all-features
npm test --prefix ui -- paste
```

The unit tests run UI logic in memory without building or launching the desktop.
The UI check includes a 300-line limit for handwritten TypeScript modules.
Rust generates `protocol.ts`, which is excluded from this check.
The linter checks exported function signatures. The TypeScript compiler
checks every generated server event kind has a matching runtime decoder.

Choose the desktop suites that cover the change. For example, `paste`
checks long clipboard text, `files` checks on-request sharing,
`reload` covers webview recovery between two tool reviews and during completion,
`live-context` checks the context ring through approvals, reconnect and Stop,
`input-limit` retries an oversized message and its file on a larger model,
`large-output` compares a complete Shell log with the excerpt in model history,
`tool-budget` checks the last tool result and the next turn,
`steer` checks in-turn instructions, approval order, Stop and replay,
`mcp` checks server selection, catalog reuse across Stop and fresh approvals,
`project-instructions` checks the reviewed copy, tool isolation and follow-ups,
`project-passages` checks approved retrieval from one file and denial on another,
`go-to-line` checks source navigation, cancellation and narrow windows,
`diff-preview` checks numbered changes, literal fallback, Find and source copy,
`model-tools` checks compatible defaults during a tool call and its follow-up,
`catalog-reconnect` checks deployment limits and effort after a dropped socket,
`effort-refresh` checks drafts and reasoning choices during provider updates,
`delete-ack` and `draft-identity` cover lost confirmations, identical drafts
and reload after the first Send,
`queue-effort` checks Stop and Resume when a level disappears,
`image-copy` checks the clipboard at different zoom levels,
`escape-stop` checks cancellation and controls that handle Escape first,
`bookmarks` checks message navigation, `failures` checks provider errors,
`sidebar` covers collapsed sections, `chat-numbers` checks Alt shortcuts
in pinned, paginated and folded groups, `unread`
checks background replies,
`tree-to-chat` checks adding a file reference without opening the file,
`projects` covers folders and project tools, `project-files` checks local
navigation, previews and late replies after switching chats, `file-mentions` checks local
filename search, cancellation and separate Read approval, `project-preview` checks
folder counts during a reply, `project-attachment` checks
when a temporary path has the same name as the project root, `project-rename`
checks label changes across approvals and relaunches, `project-pin`
checks pinned folders, activity and ordering, `project-unread` checks
which replies a folder can mark as read,
and `window` covers chat, attachments, approvals and recovery. Pass multiple
names to cover a change across features. Every selection includes `smoke`,
which opens the app, sends a message, verifies both a partial and a final
reply, then checks that the process and its listener shut down.

This PowerShell example runs only `smoke` in a hidden WebView2 window.

```powershell
$previous = $env:ASSISTANT_TEST_HIDDEN
$env:ASSISTANT_TEST_HIDDEN = '1'
try { npm test --prefix ui -- smoke }
finally { $env:ASSISTANT_TEST_HIDDEN = $previous }
```

Hidden tests suppress native dialogs. Use a visible window for native
controls such as maximize and restore in the `window` suite. Normal app
launches and CI keep their usual behavior.

Run `npm test --prefix ui` without names for the full desktop suite.
Use it for shared test infrastructure changes or when coverage is unclear.
Put new independent gestures in `ui/test/<name>.test.mjs` using the shared
session in `desktop.mjs`. The runner picks these up automatically. Keep
the smoke test small.

GitHub Actions runs the Rust and UI checks and the desktop smoke test on
each push. Pull requests, manual CI runs and the nightly run at 04:23 UTC
exercise every desktop suite. A failure in a different feature may therefore
surface later. Packaging also runs the full suite against the extracted ZIP.

The desktop test uses the debug executable, disposable WebView2 profiles
and isolated settings and draft directories. It closes and opens the app.
The Rust integration test starts a real server and checks the embedded assets,
the WebSocket handshake, the per-launch window credential, origin restrictions
and shutdown. The desktop test sends messages through the Runvil client to a
loopback fixture with a temporary credentials directory.

### Diagnose tool dispatch with a local model

For manual troubleshooting on Windows, give the exact selector configured
in Runvil. Use `--select` to choose it in the disposable desktop profile
without changing the global default.

```powershell
npm run test:live --prefix ui -- unsloth/unsloth/gemma-4-26B-A4B-it-GGUF --select
```

For two turns covering queue recovery, use
`node ui/test/live-queue.mjs unsloth/unsloth/gemma-4-26B-A4B-it-GGUF --select`.
This reloads during each approval and checks that the unsent draft
and remaining queue stay out of the submitted prompt.

These separate commands use real Runvil settings. Check your provider
before running it, since a remote model could incur charges. Each refuses
to run in CI or send a prompt when the displayed model differs.
Without `--select`, the desktop default must already match.
Ordinary tests always use fixtures. During a long live check, the runner
prints the current step, elapsed time and wait limit every 20 seconds.
Each wait starts a new clock. The whole turn can take longer than any
one model request.

The checks use disposable project folders, attachment copies and window
profiles. They inspect the requested operation before clicking Allow once
or Deny, trace execution and results on the socket, and open tool history.
They cover a reloaded project, a directory lookup followed by a read,
recovery from a missing file, Shell, Grep and a declined read. An unexpected
request stops that scenario before approval. A different model response
alone does not establish a bug. Reproduce the event sequence with a
fixture before changing the harness.

The Rust protocol test compares the generated TypeScript declarations to
`ui/src/protocol.ts`. After editing the Rust message types, set
`UPDATE_ASSISTANT_TYPES=1` for `cargo test --locked -p assistant-protocol
frontend_contract_is_current` and update the runtime validator.
