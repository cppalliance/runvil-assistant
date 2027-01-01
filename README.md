# Runvil Assistant

On Windows, extract `runvil-assistant-windows.zip` to a folder and
double-click **rv-assistant.exe**. The app uses the system WebView2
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
Click **Search** or press **Ctrl+K** to find a title, draft, submitted prompt
or completed reply in the chats loaded in this window. Message matches show
an excerpt and open the matching turn. Use the arrow keys and Enter to switch,
or Escape to return to the editor. Restored conversations are searchable too;
provisional output, tool summaries and attachment bodies are excluded.

Open Search chats with Ctrl+K and enter a phrase. Each matching loaded turn
appears separately with its chat title, turn number and excerpt; results
within a chat run from earlier to later turns. Repeated occurrences within
one turn share one result. Choose the turn you want. An empty query lists
chats once each. A title or draft match appears as one chat result when no
turn in that chat matches. Searching and choosing results keep your unsent
draft and attachments intact and send no message.

To inspect a match while keeping your current chat open, highlight its result
with the arrow keys or pointer, then choose **Show preview** below the results.
The pane names the chat and turn and shows selectable plain text from its sent
messages and completed reply. An archived chat stays archived, and previewing
does not mark it read. With preview open, highlighting another result changes
the pane. **Hide preview** keeps your query, project filter, highlight and result
scroll position; Escape closes Search and returns to your draft. Clicking a
result or pressing Enter in the search field still opens it.

A title-only or draft-only result has no matching turn to preview. If a target
disappears before you preview it, **This turn is no longer available** appears
and the results refresh with your query and filter retained. Highlight a current
match and select **Show preview** again; preview never substitutes another
turn automatically. The text is read when displayed, rather than updated live;
use **Hide preview**, then **Show preview** to read the selected turn again.

If a result disappears before you choose it, choosing its old row refreshes
the list while keeping your query and project filter; choose a current
result. If it disappears while Search closes, no chat switch or jump occurs;
reopen Search, re-enter your query and reselect any project filter.

Clicking an archived result, or pressing Enter on it, restores and opens its
chat. Once restoration starts, its chat can still open if the matching turn
disappears, but selection never substitutes a different matching turn. After search actually switches
chats, reopen Search and choose Return to [original chat], or use Return to
search origin in Command palette, to return to your prior draft and reading
position. Return does not undo newer edits and is unavailable if the original
chat is removed, archived or already current.

After opening a result from Search chats, reopen Search chats and choose
**Return to <chat title>**, or use **Return to search origin** in the Command
palette. Consecutive result searches keep the same starting chat. Return
preserves its unfinished draft, attachments, caret and reading position;
a pending approval keeps focus. The action is temporary, disappears after
returning, and is unavailable while the starting chat is archived or removed.
It never restores an archived chat automatically.

Open **View → Command palette…** or press **Ctrl+Shift+P** to find existing
actions such as Files, Activity, Settings, model selection and opening a
project. It also offers window zoom, full screen, sidebar and theme toggles,
and Keyboard Shortcuts help. Type an action name to filter, use the arrow
keys and Enter to choose, or Escape
to return to your draft. Unavailable actions are omitted. **Ctrl+K** keeps
opening Search chats.

Open **File → Settings…** or press **Ctrl+,** while composing. Choose
**Enter** or **Ctrl+Enter** to send; **Shift+Enter** inserts a line break.
Choose **Light**, **Dark** or **System** appearance. System follows Windows.
Settings use the existing local draft file and survive restart. If saving
fails, your choices stay applied in this window; use **Retry saving** after
restoring storage before closing. Opening Settings preserves your draft.

In Settings, choose **Taskbar attention → Approvals only** to quiet completed,
incomplete and failed replies while keeping approval signals. **Off** suppresses
all taskbar signals; **Approvals and completions** enables approvals and all
three reply outcomes and is the default. The choice
applies to this window immediately, including while disconnected. Changing it
clears current attention, and enabling signals does not repeat events already
observed while muted. Activity still shows work needing review, and no choice
answers an approval or changes read marks.

The saved choice survives restart. If saving fails, the local choice stays
applied; reconnect or restore storage as the Settings status explains, then
use **Retry saving**. The shared status reports saving problems; it is not a
receipt for an individual choice. Other open
windows keep their local choice; the most recently connected window owns saving.

To compare models with the same unsent input, choose **File → Duplicate unsent
draft**, or select that action in the command palette. The new selected chat
copies Message, loaded attachments in their current order and sharing modes,
quotes, project, model, reasoning effort, Plugins, chat guidance, reviewed project instructions and
the staged MCP server. The source remains intact; later edits to either copy
do not change the other. Choose another model in the copy and Send each draft
separately. Changing models still follows the usual reasoning-effort defaults.
Duplication sends nothing and copies no conversation or approval decisions.

The source must be an editable chat that has never started a turn, with text,
an attachment or a quote. The File action is disabled while files are reading
or failed, or while connection/history recovery is unfinished. Wait for it to
become available, or remove a failed file selection. Queued or uncertain
submitted work also prevents duplication; another chat can keep working or
waiting for approval. A stale menu action does nothing if its source is no
longer current or eligible. Reopen the action on the intended draft; edits
within that same draft are copied when you activate it.

**Draft duplicated. Nothing has been sent.** confirms a copy in this window.
If saving fails, both copies remain editable; use **Retry saving**, rather than
duplicating again. Eligible unsent text, project, model, effort and Plugins
follow existing draft persistence. Attachments, quotes, staged project instructions
and MCP selection stay only in this window: restore and review them before
sending after closing or reloading. Drafts without message text or chat guidance
are not saved. Switching between copies does not preserve
native text Undo across chats.

For a long draft, choose **Expand message editor** or press **Ctrl+Shift+E**
while Message has focus. The larger editor preserves text Undo, selection
and attachments. Use Escape or the collapse button to return to chat;
Escape closes the larger editor without stopping a running turn. Opening
chat Find, jumping to an approval or navigating messages reveals the
transcript again. File Find stays independent.

Inside the larger editor, choose **Find in draft** to locate literal text in
Message, ignoring case. A short single-line selection fills the search box.
Results come in pages of one hundred. Use **Previous matches** and **Next matches**
to reach later results, then click a result or use the arrow keys and Enter.
The editor selects and reveals that exact occurrence; the search does not
replace or send text.
**Cancel** or Escape returns to the selection and scroll position from when you
opened the search, keeping the larger editor open.

Find in draft is unavailable while editing a queued message. Finish that edit
or choose **Cancel edit** to return to your separate draft before searching.
Changing chats or changing the underlying draft closes the search so an old
result cannot select text in a different draft. If a match cannot be revealed,
select it again or Cancel; Message stays unchanged. Older WebView2 versions may require an update before
the Find in draft button is available. **Ctrl+F** continues to search the chat
or file preview.

Use **View → Zoom in / Zoom out**, or **Ctrl+= / Ctrl+-**, to scale the
whole window from 50% to 200%. **Ctrl++** and the numeric keypad work too.
**Reset zoom** or **Ctrl+0** returns to 100%. The View menu shows the last
successfully applied scale. A failed change offers **Retry** and **Reset**.
Zoom resets when the window reloads or the app restarts. Inside the image
dialog, these shortcuts keep controlling the image instead.

Use **View → Enter full screen** or **F11** to fill the screen. Press **F11**
again to return to the previous window placement. This is separate from
Files full view and window zoom; it keeps your draft and open dialogs.
If the native window operation fails, a notice explains how to retry.

Use **Edit → Find** or **Ctrl+F** to search text in the current chat or file preview.
Select a short, single-line passage in that view before pressing **Ctrl+F**
to search its literal text. Without an eligible selection, Find keeps that
view's previous query; selecting text in Message does not replace it.
The Edit menu's text commands act on the field you were using, including
Find and Filter files. They preserve the browser's undo history. Clipboard
access that finishes after you change fields or chats is discarded.
Find includes public tool output inside collapsed activity. It opens the
active match and restores its temporary expansion when you move away or
close Find, preserving disclosures you open yourself. Use Enter or
Shift+Enter to cycle through matches, including code blocks. Escape returns
to your draft. Find highlights up to 1,000 matches.

Choose **Return to reading position** in Find to close Find and scroll back to
where you opened it. It restores the saved scroll position and keeps your draft
unchanged. **Escape** and **Close find** leave you at the current result. Find
undoes sections it opened temporarily; sections you changed yourself keep your
choice. Resizing or changing the layout can shift which text appears at the
saved position. Switching chats, files or preview modes starts a new Find session.

Choose **View → Go to turn…**, or **Go to turn…** in the Command palette,
to jump to a numbered turn in the current chat. Enter a whole number, inspect
the original prompt preview, then choose **Go to turn** or press Enter.
Opening and previewing leave the chat position, Files view and expanded editor
unchanged. Confirmation reveals the chat, collapses the expanded editor if
needed, and focuses that exact prompt.

Numbers count submitted turns, including failed and incomplete turns.
Steering instructions belong to their original turn. Numbers stay fixed while
the dialog is open; reopen it to include new turns. Invalid input stays in
the dialog for correction. If the selected turn disappears, confirmation keeps
the dialog open with **That turn is no longer available**. Choose another
available captured number or close and reopen. The action never substitutes
another turn.

**Cancel** or Escape keeps the Files view and restores the original focus,
selection and scroll position where still available. Switching chats closes
the dialog without restoring the old chat. Navigation preserves your draft
text, attachments and quoted passages, queued messages and pending approval,
and sends nothing. The action is
unavailable when the current chat has no submitted turns.

After a turn ends, choose **Show all activity** above its activity to open
its folded messages and tool details, or **Collapse activity** to close them.
These controls affect only that turn, and closing Find keeps your explicit
choice. An **Outcome unknown** warning stays visible when details are
collapsed; check what the tool may have changed before retrying.

Select part of a rendered reply and choose **Add to chat** or press
**Ctrl+1** with the selection toolbar visible. Click the
selection count to review the passages. Choose **Remove** beneath one excerpt,
or **×** to remove the group; your message and attachments stay intact.
You can attach up to eight passages totaling 64 KB. They go to the model
as quoted text when you send a follow-up. These quoted passages are not exposed as
files. Selections on sent messages remain available to inspect and are read-only.
Open **•••** on a chat and choose **Rename**, or use **Ctrl+Alt+R** on
the current chat. Press Enter to save or Escape to cancel. A custom title
is independent of the first line of your draft. Saved custom titles survive
restart for completed chats, including chats you archive and restore.

Choose **Pin** in a chat’s menu to keep it at the top of the sidebar.
Press **Ctrl+Alt+P** to pin or unpin the current chat. With another chat's
menu open, **P** pins or unpins that chat and **R** opens Rename.
Click **Pinned** to fold or expand the list. **Unpin** returns the chat
to its project or to Recents. Saved pins survive relaunch for drafts and
completed chats. A saving warning means the latest names or pins may not
survive closing; restore storage and retry saving in Settings.
The filter beside Search opens **Chat sidebar options → Show sections**.
Check or uncheck **Pinned** or **Projects** to change the sidebar. Hidden
chats are still available through **Ctrl+K**.

Collapse Recents, Pinned or a project folder while a chat runs. The
ring moves to its heading. **Needs approval** appears when a tool is
waiting. Press **Ctrl+Alt+A** to reveal the chat and review the request.

A blue dot marks an unread result or a manual reminder. These marks survive
restart and synchronize across windows using the same profile. Right-click
a chat in the sidebar and choose **Mark as unread** to leave a reminder
without switching chats. **Ctrl+Shift+U** marks the current chat after its turn
ends. Later replies keep a manual reminder. Choose **Mark as read** to clear
it without switching; **U** activates the displayed action in the chat menu.

Deliberately opening a chat marks its observed result or reminder read once
that result is displayed in the focused window. Restoring the previous
selection, reconnecting, or revealing a chat after full Files view does not
mark it read. Full Files, narrow Files overlays and modal dialogs block
automatic reading. Press **Ctrl+Alt+B** to hide Files, then click the selected
chat's sidebar row again or choose **Mark as read**. A new completed result
displayed in the current exposed chat can become read automatically; a manual
reminder prevents that. Reading a chat never approves a tool request.

**Mark as read** and a project's **Mark all as read** use the versions captured
when their menu opened. Project marking includes pinned chats and older chats
under **Show more**. If a newer completed result or reminder arrives, that
chat's captured change is skipped entirely and its current mark stays. Busy
chats are also skipped while eligible captured chats proceed. Review current
state before choosing a fresh action.

Marks change after server confirmation. The bottom notice reports the latest
explicit action: saving, saved, changed or skipped, or not confirmed.
**Dismiss** hides it; a new action replaces it. An absent dot before state
loads does not mean the chat is read. Unavailable state and pending writes
are explained on the row and its disabled menu action.

If saving was not confirmed, close any open dialog and choose **Reconnect**
beside connection status, even after dismissing the notice. Reconnect is also
available when previously confirmed state becomes unavailable. It preserves
the current draft and does not repeat the mark. Wait until the chat's marking
actions are available again, review its current dot, and choose a fresh action
if needed. Recovery does not prove which lost request saved.

Press **Ctrl+Shift+P** and choose **Open next unread chat: [title]** to open
the named chat. The action appears only when another unarchived chat is
unread. It follows the existing newest-first chat order after your current
chat, wrapping to the beginning and skipping archived chats. Chats hidden
in collapsed sections or under **Show more** are revealed; only the opened
chat's unread mark clears. Your draft and reading position are preserved
when you return. Escape cancels and restores the caret. If a pending
approval receives focus, review it; opening the chat makes no decision.
If the next candidate changes while the palette is open, choosing the old
entry refreshes the choices; choose again.

Click the sidebar bell or press **Ctrl+Alt+U** to open **Activity**.
It lists running chats, pending approvals and unread results in this window.
Search chat titles or filter to **Needs approval** or **Unread**. Use the
arrow keys to focus a row and Enter to close Activity and open that chat.
Escape closes Activity without switching while the dialog is still open.
After opening another chat, select your original chat in the sidebar to return
to its draft. **Mark all chats as read** captures current unread versions when
clicked, including chats hidden by the filters. Changed or busy chats are
skipped. Running work and pending approvals remain, and later results can
become unread again. Opening Activity never answers an approval.

When a turn finishes or needs approval while you are away, the taskbar asks
for attention. Returning preserves your current chat and draft. Open Activity
to choose the waiting chat; returning never answers an approval. If the native
attention signal is unavailable, Activity remains usable.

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
of up to 1,024 UTF-8 bytes. Finish or stop this project's running turns first so
that the project name on any approval stays consistent. Work in other projects
does not block renaming an idle project. Renaming only
changes the local label. The folder and its files stay where they are.

**New chat** starts outside the project. The app keeps folder paths in
its local draft file. Adding a project sends nothing to a provider.
Choose a folder with a readable name. Names in right-to-left languages work.
The app rejects new names containing control characters or explicit text direction marks.

When you send a message, the model gets a brief description of its
workspace for that turn. It knows whether a read-only project is available
under `/project/`, which temporary text copies are available and
that plugins may request permission. This description omits the local
path, project name and file list. Removing the project updates the next
request. Previous messages and approved tool results remain in the chat.
An approved **Read** or **Grep** can share text
from project files with the model.

Click the panel icon in the header, whose tooltip is **Files (Ctrl+Alt+B)**,
or press **Ctrl+Alt+B** to open the right-side panel. Without a project,
choose **Open project** to browse a folder. Canceling or failing to open the folder keeps the panel and your draft. Selecting a
project opens its file tree; an existing draft stays available in Recents.
The preview is on the left and the file tree is on the right. Drag the
panel's left edge to resize it, or the divider beside the tree to change
the tree width. Focus a divider and use **Left/Right**, or **Home/End**,
to resize from the keyboard. Sizes stay with this window when Files is hidden.
In a narrow window, Files fills the window while both panes remain available.
Choose **Enter full view** in the preview header, or press **Ctrl+Shift+F**,
to expand Files beside the sidebar. **Exit full view** restores the split
width. The tree divider still works in full view. Hiding Files preserves
the view; closing its last tab resets it. Selecting a chat brings that chat back
into view without answering or cancelling a pending approval.

Press **Ctrl+P**, or choose **Search project files** from File or the command
palette, to open Files and focus its existing filename filter. Type, press
**Down**, then **Enter** to preview a matching file. Searching preserves
the current preview until you activate a result. **Escape** clears a nonempty
filter; pressing it again closes the tab. With no project, choose a folder
first, then press **Ctrl+P** to search it.

Expand a folder with **Right** or click it. Open a file with **Enter** or
a click; the tree, expanded folders and filter remain available beside it.
Each opened file has a tab above the preview. Select a project tab to reread
its current contents, including selecting it again after a read error.
Opening the same project path selects its existing tab. Attachment tabs
keep the original supplied snapshot, even when a project file has the same name.
Switching tabs remembers each file's reading position in this window. Source
and rendered previews keep separate positions, including after Find or Go to
line. Project tabs still reread current contents; shorter files move the
saved position to the nearest available point.
Close a tab with its **×**, **Ctrl+W**, or **Escape**. Closing the active tab
selects its right neighbor, otherwise its left; closing the last hides Files.
Hiding Files preserves the tabs. Changing chats or projects clears them.
Browsing stays local. It adds nothing to the prompt and grants no model
access. The tree can show folders with up to 1,000 entries. Names made
entirely of whitespace are unavailable in Files and to project tools.
Spaces inside a name are preserved exactly. The viewer accepts
UTF-8 text up to 1 MiB and formats Markdown up to 64 KiB. PNG and JPEG
images up to 4 MiB fit inside the same panel. Their format comes from the
file contents, so a misleading extension does not change the preview.
The tree remains available beside images, and **Reveal open file in tree**
works for them too.
Unsupported, oversized, missing, or damaged files show an error without
changing the draft. Browsing an image never attaches it or sends it to a model.

To find a file inside a collapsed folder, type part of its path in
**Filter files**, including spaces. The local search shows up to 12
case-sensitive matches. Press **Enter** to preview the first result or
**Down** to choose another. **Clear file filter** or **Escape** returns
to the expanded folders. Starting an **@** search cancels a pending filter.

While previewing a draft mention, deleting the link closes its preview.
After choosing another file from the tree, you can edit that link without
closing the new preview. Escape returns to the original link if it still exists.

In a project file preview, select **Reveal open file in tree** to clear
the filter, expand the folders leading to the file and focus it while
keeping the preview open. You can also use the visible tree or filter
directly. These actions do not share file contents with the model.

Right-click a file in the tree or focus it and press **Shift+F10**.
**Add to chat** inserts the same link as an **@** mention at the cursor.
You can undo the insertion with **Ctrl+Z**. This leaves the file unopened
and the message unsent. Press **Escape** to dismiss the menu.

For a file or folder, choose **Copy project path** from the same menu to copy
its exact path, such as `/project/docs/Guide.md`. The current preview and draft
stay in place. Copying also works when the file is too large to preview.
If clipboard access fails, the Files panel explains it; choose the action
again to retry.

Choose **Chat instructions** in the composer to save guidance for future turns
in the current chat. Enter text and choose **Apply**; the control changes from
**None** to **Set**. Apply sends nothing and preserves your draft, attachments,
quotes, selection and native Undo. **Cancel** or Escape discards only edits in
the dialog. Enter adds a line. Accepted text keeps its exact spacing and is
limited to 64 KiB (65,536 UTF-8 bytes); an oversized edit stays open for correction.
Choose **Clear text**, then **Apply**, to stop including guidance. Applying
whitespace alone also clears it.

You can change guidance while a turn runs. That turn, its tool follow-ups and
steering keep the text captured when it started. A queued turn captures the
current guidance when it starts: use **Pause queue**, apply the desired text,
then **Resume** to choose deliberately. Finish or cancel an active queued-message
edit before changing guidance. Each sent message with a capture has a read-only
**Chat instructions for this turn** disclosure, including failed turns. A turn
without guidance has no disclosure. Clearing
the preference does not rewrite those captures or earlier replies. The guidance
is user-authored model context; it grants no tool permissions.

Applied guidance is usable immediately in this window. Check **Settings** for
shared saving problems and use **Retry saving** after correcting them, including
after clearing guidance; retrying saves the current preference and sends no
message. This shared status is not a receipt for one particular change. Restart
restores the last successfully saved preference, including an instruction-only
unsent chat, independently of old turn captures. Attachments and quoted passages
are not added to saved drafts by this feature. Reconnecting the same window keeps
local applied edits and the dialog buffer for the same chat and project; switching
chats or projects discards an unapplied dialog buffer. New chats start with no
guidance; **File → Duplicate unsent draft** copies guidance independently when
the source has never started a turn and has no queued or uncertain work, as
described above.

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
choose **Remove project**. Finish this project's running turns first; work in
other projects can continue. **Remove** moves
unpinned chats to **Recents**, keeps pins and ends access to the folder.
Files stay on disk. A message still waiting to start in a removed project
is rejected before inference. Reopen the folder to send it there.
Previous messages and tool results remain in their chats across launches.
Each conversation has a local Runvil journal containing its submitted turns,
public activity and private model history. Restarting lists saved chats in the
sidebar; select one to inspect its transcript or continue the conversation.

To put away a finished chat, open its menu and choose **Archive**. Clear or
send its draft, attachments and queued messages first; running chats stay
visible until they finish or you stop them. Archived chats leave the sidebar
and project counts while keeping their conversation history.

Open **Archived chats**, search its titles and choose **Restore and open**.
Regular chat search also labels archived results with that action. Restoring
never sends a model request. Closing the restore dialog keeps your current
selection even if confirmation arrives later.

Archive membership survives restart after saving. If confirmation is lost,
the chat stays read-only until reconnect or an explicit retry confirms its
state. A saving warning means the accepted change may not survive closing;
restore storage and choose **Retry saving** in Archived chats.

To delete a chat, open **•••** or right-click its title and choose **Delete**.
**Ctrl+Shift+Delete** opens the confirmation for the current chat.
Before confirming, cancel or press Escape to keep it. Finish or stop this
chat’s running request first; an idle chat can be deleted while others work. Once confirmed, deletion removes the chat and its
saved draft together. Other drafts with identical titles or text stay put.
It cannot recall anything already sent to a provider.

If the confirmation reply is lost, the chat stays visible and read-only.
Closing the warning doesn't cancel the deletion. Reconnect or retry
**Delete** for that chat. You can keep editing other chats in the meantime.
Confirmation means the app removed the chat's journal and its current view.
The draft file is saved separately; a crash before its next write can still
leave a draft on disk, but does not restore the deleted conversation history.

Reloading the window keeps the selected project even before you type a
first message. The window remembers only its project ID. A restored turn
or selected draft takes priority. **New chat** outside a project clears
the selection. Plugins still apply their own permission policy.

Unsent new chats reopen with the app. The local draft file holds the text,
model names, a stable ID for each draft and which draft was selected.
Clear the text to remove a saved draft. Unsent file attachments stay in memory.
Eligible plain follow-up text is saved too, as described below; completed
conversations use their separate journals.
Saved drafts must use the current format with valid unique IDs. Unsupported
or unreadable saved data fails startup and is left intact.
If the app cannot locate or open its data folder or conversation journals,
startup fails before opening the window. Correct the location or close the
other app using that profile, then relaunch. An unreadable or malformed saved
draft file also stops startup; Assistant leaves it intact instead of opening
a replacement profile or an empty conversation store.
The app leaves unreadable files untouched. If Windows briefly blocks replacement,
the app retries for up to 300 ms. If saving still fails, keep the window
open. The next edit retries with your latest text. The warning clears
after the app successfully replaces the draft file. If you must close
while this warning is visible, copy any new text first. A failed final save
can leave older drafts on disk, including ones you just deleted.

Launchers can set `RUNVIL_ASSISTANT_DATA_DIR` to an absolute folder to
keep drafts and project registrations separate. Leave the variable unset
to use the normal profile. An empty or relative override fails startup;
it never opens a temporary replacement or the normal profile. Correct the
path and relaunch.

## Chat

Use the top arrows to move between chats. Click **Recents** to fold or
expand the sidebar list. The title above a conversation opens its Rename,
Pin or Unpin, and Delete menu. A small spinner marks the chat currently in progress.

Choose **View** to switch between the dark and light themes. The local
profile keeps your theme and sidebar section choices even if you have
no drafts. **Help → Keyboard Shortcuts** or **Ctrl+/** lists common actions.
Search by action name or displayed keys, such as `zoom` or `Ctrl+=`.
Clearing the search restores the list. Escape closes help and returns focus
without changing your draft or stopping a reply.
Press Alt with F, E, V or H to open a menu and use the arrows to navigate.
Home and End select the first and last available commands; Escape returns
focus without stopping a reply. View also provides Files, Files full view
and Activity, using the same actions as their keyboard shortcuts.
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

Open the model picker to search saved choices, recent choices and models from
all configured providers. Provider lists load automatically, one at a time.
Filter by name and use the arrow keys and Enter to select an exact model.
**Refresh models** reloads every provider; **Retry** beside a failed provider
retries only that provider. If a refresh fails, its last loaded list stays
visible and is labeled. Configure provider credentials in Runvil.

Completed lists and their context limits remain available when you reopen the
picker on the same connection. Reconnecting clears these lists; the next open
loads them again and keeps your selected model. Escape closes the picker,
cancels the pending lookup and discards queued lookups. You can also enter an
exact Runvil selector such as `openrouter/vendor/model` in **Runvil model**
and choose **Use model**, including when discovery fails. Selecting a model or
closing the picker preserves your draft and attachments.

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

Select the same server again to recheck its settings and obtain the catalog
Runvil currently provides. Runvil owns discovery caching and freshness;
starting a new chat does not force a fresh network discovery. Existing turns
keep their captured catalogs if another selection fails. Runvil checks the
settings again before dispatch, and a change invalidates the old route.
After **Stop**, a later turn uses its current approval settings. After a transport
failure, select the server again. Check what happened before repeating a call;
reselection never repeats it for you.

Completed MCP calls appear in the same generic activity history as local tools.
Expand a call to inspect its plugin-supplied permission details and output.
Failed and declined calls remain visible with their reported outcomes.

The MCP plugin supplies its rendered tool descriptions and wire aliases. Its
permission request identifies the selected server and original tool and includes
the proposed JSON arguments. Assistant displays those supplied fields literally.
Choose **Deny** to refuse the request or **Allow once** to authorize it. The
turn-only choice covers later MCP requests in that turn; process-wide
**Disable approvals until restart** also applies to MCP.
Runvil Assistant grants the server no
access to the chat's virtual files. A local server still runs with its own
permissions. Stop and timeouts cannot undo external actions. Check what
happened before trying again. MCP tools are available through Runvil's
`GetDynamicTools` and `CallDynamicTool`. The model searches tool names and
requests individual schemas as needed instead of receiving the whole catalog
on every request. Assistant no longer rejects catalogs at 64 tools or 64 KiB
of definitions; the MCP Plugin still owns its catalog and transport limits.

If the server rejects the arguments, you and the model see guidance to
check the parameters and the previous outcome. The server's private error
details stay out of the transcript. A corrected call follows the current
approval settings.

The model list shows context limits when Runvil reports them. Loading a
provider refreshes its model details for this app session. Runvil applies
the selected deployment's limits and reasoning levels to the next turn.
Reconnecting preserves the last completed listing and **Alt+M** choices
without another provider request. Restarting the app clears discovery.
Other models continue to use their local profiles.

The **Reasoning effort** selector appears next to the model when Runvil
confirms a level works with tools. If a catalog lists levels without
confirming thinking support, the app keeps **Default** and hides those
choices. With **Plugins → None** and no tool exchanges in the chat's retained
history, text-only models are allowed and **Default** preserves the provider's
thinking setting. Enabled plugins or retained tool history still require
tool compatibility. If that requires switchable thinking to be off, the app
requests it for the whole turn. Compatibility is checked before starting
MCP, and an explicit effort choice is never silently replaced.

Switching back to a model immediately restores
its known options. After reconnecting or successfully loading a catalog,
the app rechecks your saved choice. While it is unconfirmed, **Send** and
**Resume** stay disabled. Your message, files and queued follow-ups stay
in place. You can still stop an active turn. If the level is unavailable,
choose **Default** or another listed level. A failed catalog refresh
keeps the previous options.
A selection applies to each request in the turn,
including tool follow-ups. Switching models resets the override.

Choose **Generation limit** beside the model controls to limit generated tokens
per model request. Clear **Default**, enter a positive whole number in **Limit**,
then choose **Apply**. **Cancel** or Escape leaves the applied choice unchanged.
Invalid input stays in the dialog for correction. Applying a limit preserves
your message, attachments and other draft choices, and sends nothing.

**Default** uses the model's settings. An explicit limit includes reasoning
where the model counts it, and remains selected when you change models. Every
model request in the submitted turn, including tool follow-ups and steering,
uses that turn's captured limit. A turn can make several requests; this is
neither a whole-turn token budget nor a spending limit. Other chats keep their
own choices. Controls are unavailable while the chat runs or while editing a
queued message. To change the limit for queued work, choose **Pause queue**
before the current turn finishes, wait until idle, apply the limit, then
**Resume**. Queued messages take the current choices when they start.

Send uses the applied local choice immediately. In a new chat with unsent text,
the text and settings save through the existing draft mechanism; attachments
and other rich context remain in this window. Use **Retry saving** if storage
reports a problem. Empty drafts are not saved.
An already-started chat restores its last submitted choice after reopening,
so a later unsent settings change in that chat is not retained across restart.

Models may reject a limit or its combination with reasoning and tools. If
Assistant reports that these model settings cannot be used together, that
failed turn has made no model or plugin call. Recover the prompt, change the
limit, model or effort, then Send explicitly. Later provider or transport
failures can have effects; inspect the activity before repeating work.
If an answer is marked **Incomplete** because it reached its output limit,
review it before explicitly asking for a continuation.

Choose **Tool calls** beside Generation limit to limit calls across one turn.
In **Tool calls per turn**, clear **Default**, enter `4` in **Maximum calls**,
then choose **Apply**. The composer shows **Tool calls: 4**. Apply sends nothing
and preserves your rich draft, selection, native Undo and generated-token
setting. Invalid input stays open without changing the applied choice; enter a
whole number from 1 to 64 or choose **Default**. **Cancel** or Escape leaves the applied choice
unchanged. A dialog opened for one chat or project cannot apply to another.

The choice applies to new turns in this chat until changed. Other chats keep
their choices; changing models preserves it. New chats start at **Default
(64)**, and duplicating an unsent draft copies its applied choice independently.
Denied, failed and unavailable calls count. Nested operations and multiple
permission questions within one call do not count separately. This does not
limit generated tokens, provider-internal tools or spending. Steering shares
the running turn's remaining budget. Remaining calls in an exhausted batch are
skipped; later model requests offer no tools. A final answer is not guaranteed,
and existing error and output limits can stop tools earlier.

The control is unavailable while this chat runs or while editing a queued
message; finish that edit or choose **Cancel edit** first. To change a later
queued turn, **Pause queue** before the current turn
finishes, wait until idle, apply the new limit, then **Resume**. Each queued
turn captures the current choice when it starts and gets its own budget.
Reconnecting preserves a running turn's choice and consumed calls.

The applied choice works in this window even while saving fails; use the shared
**Retry saving** action. Never-started chats save it with unsent text; empty or
image-only drafts do not. After restart, an already-started chat restores its
last submitted choice, losing later unsent changes. Restore missing attachments
or quotes before sending. If a turn fails after tools ran, inspect its activity
and the actual destination before repeating work: activity alone may not prove
the outcome. Effects remain, but failed private exchanges are not retained as
model context. A fresh explicit turn gets a fresh budget and can repeat effects.

You can continue ordinary text and tool exchanges on a different model.
If a provider returns private data needed to resume the exchange, the
app binds that chat to its original Runvil server/model ID, endpoint URL,
and wire dialect. Changing any of those rejects the next request before
inference or MCP discovery. Switch back to continue, or start a new chat.
The binding also survives restart; provider replay data never reaches the UI.

Press **Enter** to send or **Shift+Enter** for a new line. The button becomes
**Stop** while a reply streams. Press **Escape** to stop a reply in the
current chat. Escape dismisses an open menu, dialog or Find first.
While a tool is waiting for approval, use **Stop** to cancel the turn.

If you see **Incomplete**, hover over the status to read why. A reported
token limit suggests asking for a smaller continuation. A reported content
filter asks you to review or revise your request. When no recognized reason
was recorded—including older saved replies—the status says no specific reason
is available. These committed incomplete replies, including filtered replies,
remain in follow-up context; their text and recorded reason survive restart.
Queued messages pause, and continuation never starts automatically: review the
reply before sending another message or choosing **Resume** to run the queued
messages in order. Uncommitted fragments from failed or canceled turns keep
the separate Saved for reference behavior below.

If the chat reaches the model’s context limit, shorten the request,
remove attachments or select a model with a larger context window.
You can also start a new chat. Assistant keeps the current chat intact.
A rejected credential, a temporary rate limit and an exhausted quota
each show different guidance. The app keeps provider error bodies out
of the chat.

If a response fails or you press Stop after public text arrives, the received
fragment remains available to copy and reopen after reconnect or restart. It is labeled
**Incomplete response. Saved for reference.** The app keeps up to the first
1 MiB of its received preview and labels fragments truncated by this limit.
This display record does not replace the saved history used for later model
requests. A stopped turn still shows **Stopped** and never resumes itself.

Retrying starts a new turn with fresh approvals and may use the provider
again. Stopping cannot undo provider usage. On a failure or cancellation
the app restores your prompt if you haven't started another one. Your
accepted steering messages follow the original prompt in that draft.
If a failed turn had an approved tool start or a returned tool result,
the failure also explains that retrying can repeat effects. Review its retained
activity first. A denial alone does not produce this warning, and reconnecting
shows the same explanation without repeating work.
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

If the connection drops, active turns keep running independently in the app.
Reconnect to catch up on missed output or see the same unanswered approval.
If a click never reached the server, the original question returns. Check
the command and choose again. Once the harness dispatches an approved
tool, reconnecting shows the running call with its original arguments.
The approval buttons stay gone and reconnecting never repeats the call.
**Stop** cancels the turn. It cannot undo an external action.
Queued messages stay paused and edits made offline stay in the composer.
The server checks both the chat and turn before returning activity,
stopping work or applying an approval. Switching chats cannot redirect
a late approval or Stop to another turn. Live subscriptions follow the current
turn; the Runvil journal retains committed activity and conversation history.

After an app restart, completed turns reopen as history. An unfinished turn
is marked interrupted: a dispatched external action may have completed, but
Assistant does not retry it or infer success. Inspect the recorded activity
before starting fresh work. Old approvals are display-only; no decision,
queued message, or plugin permission grant is replayed. Temporary plugin files
and attachment access expire. Submitted attachment content may remain in model
history, but reopening a chat does not make it available as a tool file.
An invocation intent is committed before entering a plugin, and its outcome
is committed before the next model request.

If the webview reloads while turns are pending, it recovers each from the
running app while preserving the selected chat or unsent draft. The window
keeps only opaque chat and turn IDs in session storage for this purpose,
plus the selected chat ID. If the window reloads just after **Stop**, the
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
After a turn ends, eligible plain follow-up text can be saved for reload or
restart, as described below. Waiting messages remain in this window only;
their queue is not restored after the turn ends.

While a turn is still active, reload restores up to eight queued text messages in order, paused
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

The reloaded page shows only the recovered turn in each pending chat. Earlier transcript rows,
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

After removing a selected file or image, choose **Undo** to restore the most
recent removal with the same content and order. Text Undo stays independent.

When all attachments have finished loading and the draft has at least two,
choose **Remove all attachments** beside the selected attachments. The button
is hidden while attachments are loading or a file-selection error is shown,
and disabled when the draft cannot be edited. This removes the whole attachment
selection in one action without changing your message text, current text
selection or caret, quoted passages, Plugins or project instructions.

In the notice below the attachment area, choose **Undo** to restore the same
attachments in their original order and sharing modes. Undo leaves your current
text selection and caret in place, and text edits made since removal stay intact.
The action sends no message and changes no files on disk. Undo is disabled while
the draft cannot be edited.

As with individual removal, only the latest removal can be undone. Sending or
queueing immediately clears Undo; switching chats, replacing or reordering
attachments, selecting, pasting or dropping more files, reloading, or dismissing
the notice also clears it. After that, attach the files again if needed.

Right-click a thumbnail or the image in the preview and choose **Copy image**.
On a focused thumbnail press **Shift+F10** to open the menu with the keyboard.
Copying puts a full-size PNG on the clipboard, even for JPEGs and zoomed
previews. It leaves the draft and any sent message unchanged.

With multiple selected images, that thumbnail menu also offers **Move image
earlier** and **Move image later**. The chosen order is sent to the model.
Text attachments keep their positions and sharing choices; the moved thumbnail
keeps focus. Reordering clears the previous attachment-removal Undo option.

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
the file has focus. These shortcuts work with Find open. Another open tab
becomes selected; closing the last returns you to the attachment.
**Escape** closes Find first, then the active tab.
The viewer uses the local copy. It never reads the file again or sends
its contents to a provider. Changes made later by tools affect only the
temporary workspace for that turn.

With focus in a file preview or its Find box, press **Ctrl+Tab** for the next
open file or **Ctrl+Shift+Tab** for the previous one, wrapping through the tabs.
Switching files closes Find and preserves each file’s reading position.
The shortcut does nothing in the chat composer, with a menu or dialog open,
or when only one file is open. If a project preview cannot load, its error
stays visible. Click its selected tab again to retry reading it.

With a file open, click the same panel icon in the conversation header
or press **Ctrl+Alt+B** to hide it and return at the same reading position.
On narrow screens, use the shortcut to get back to the chat. Closing the
tab or removing the attachment releases that tab and selects another if available.

Right-click a tab or press **Shift+F10** while it has focus for **Close tab**,
**Close other tabs** and **Close tabs to right**. Opening this menu keeps the
current preview. Bulk close preserves it when possible and loads at most one
surviving tab. Escape returns focus to the tab.

Use **Ctrl+Shift+T** to reopen the most recently closed file in this chat.
Repeat to move back through up to 25 closures. A removed attachment is
skipped even if you add a different file with the same name.
Reopened project tabs reread the current file and require the same project.
After bulk close, reopening starts with the rightmost closed tab and works left.

In **File viewer options**, choose **Word wrap** to fit long lines in
the panel. Choose **Copy file contents** to copy the original text,
including its original line breaks. If copying fails, the file stays
open so you can try again.

For text opened from a sent message, answer, code block or tool output,
choose Show in chat from File viewer options to return to the place that
opened it. The action closes Find, opens any folded sections needed to
reveal that place, and leaves those sections open. Your draft stays
unchanged and the file tab stays open. In a narrow window or Files full
view, Files hides so you can see the chat; choose Files again to return to
the preview. Project previews and unsent attachments do not offer Show in chat.

In Files, open a text attachment, an answer’s code block, or a completed
tool output, then choose **Save a copy…** from the options menu. Pick a
destination in the native dialog to save the exact original text, including
when a rendered preview is shown. Cancel leaves files unchanged. If saving
fails, **Save again…** opens a fresh dialog. If completion cannot be confirmed,
check the chosen file first; choose **Save again…** to open a new dialog if
another copy is needed. Nothing retries automatically. Switching tabs or
chats dismisses stale feedback. Project-file and image previews do not offer
this action.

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
A project reserves `/project` for its read-only files. Rename an attachment
named `project` before sending it in a project chat. Outside a project chat,
that attachment name works like any other file name.
Plugins can use the supplied copies according to their own permission policy, and returned tool output goes to the model. Removing another file leaves the **On request** label in place.
Files without this label send their full text with your prompt.

For screenshots choose a vision model. You can send or queue an image with
an empty Message field; the app sends the image blocks without adding
placeholder text. Image filenames stay in the window. The provider may
reject images on unsupported models. A rejected image remains available
with your restored draft so you can change the model, remove the image or
retry explicitly.

Hover over your message or tab to **Copy message** for the original prompt,
including line breaks. Attached files are excluded.

Choose **Use text in new chat** beside it to open that exact prompt in a new,
unsent draft. The new chat uses the current project and normal new-chat
settings. Review or edit the text, then send explicitly. Your original chat,
follow-up draft, queued messages and pending approvals remain intact.
This action copies text only; add any needed attachments or context yourself.
It also works offline, using the same saving and retry behavior as other drafts.

Completed answers support Markdown, including tables and fenced code.
Hover over an answer or focus its actions with Tab. **Copy** preserves
the whole answer's Markdown. **Copy code** takes just one code block.
**Copy turn as Markdown** copies that completed or incomplete exchange: its
prompt, steering, public activity summaries and answer, including quoted
passages and attachment names. It excludes neighboring turns, unsent drafts,
attachment bodies and provisional output. Clipboard failures remain visible
so you can retry without re-running the turn.
Press **Ctrl+Shift+;** to copy the last code block from a finished reply
in the current chat, even if a later reply contains only prose. The
shortcut preserves your draft selection. It leaves the clipboard alone
when the chat has no code blocks.
Use **Enable word wrap** to read long lines. Links and images appear as text.

Open Command palette (Ctrl+Shift+P) and choose Copy last completed answer
to copy the exact Markdown of the latest completed answer loaded in the
current chat. Partial responses and progress are skipped; the action is
absent when no completed answer is loaded. Your draft stays intact and
nothing is sent. If Copy failed appears, reopen the palette and choose
the action again to retry. If a newer answer finishes while the palette
is open, choosing the old command refreshes the choices without copying.
Search for Copy last completed answer again and select it.

Choose **View code in Files** on a completed answer's code block to read its
exact code snapshot with Find, word wrap, Copy and full view. Closing and
reopening the tab keeps the same snapshot. Its language label is not a file
path; viewing it does not execute code or send another model request. Your
draft stays in place. Partial answers and progress do not offer this action.

Choose **View answer in Files** in the completed answer toolbar to read its
Markdown in Files. Turn off **Rich preview** in **File viewer options** to
inspect the source. The tab keeps the exact answer for Find, Copy and
**Save a copy**; closing or reopening it leaves your draft intact and sends
nothing. Answers above 64 KiB open as source text. Partial responses and
progress do not offer this action.

After a turn ends, open the chat menu and choose **Copy as Markdown**
or press **M** in that menu. Right-click another chat to copy it without
switching. The copy includes sent messages, quoted passages, attachment
names, public progress, tool commands and final answers. It omits unsent
drafts, attachment bodies and raw tool results. Review the text before
sharing it, since commands and answers may include sensitive information.

Choose **Save loaded chat as Markdown…** in that menu, or press **S**, to
save the same public text through the native Save dialog. It captures the
currently loaded transcript once; it does not fetch missing history. You
can save another chat from its menu without switching or changing your draft.
The dialog chooses the destination and confirms replacing an existing file.
Closing it without choosing a file writes nothing. If writing fails, choose
a writable destination and try again. If saving cannot be confirmed, check
the chosen file before **Save again…**, which opens a new dialog. No retry
sends a message or runs a tool.

Chats run independently: send in chat A, switch to B, and send another
request while A continues. Each chat has its own progress, approvals, Stop
action, and queue. Up to 64 chats can run at once; finish or stop one to
make room when that limit is reached. The sidebar shows each active chat
and flags chats needing approval. **Disable approvals until restart**
still applies across the process.

Only one turn runs within each chat. While a reply is running, type a follow-up in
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

Choose **Pause queue** to keep waiting messages unsent while the current turn
finishes. It leaves the current work and approval decisions intact, along
with your draft and the waiting order. Choose **Resume** when ready to send
the next message. Plain-text waiting messages can survive closing the app;
restored queues always start paused.

Use **Steer** on a queued text message to redirect the current turn. It
takes effect after the current model response and any tool replies. You
still decide each approval separately. The instruction appears in the
conversation once the turn uses it. If the turn ends first, the message
stays in the paused queue. You can steer up to eight times per turn.
If a connection drops before **Steer** is confirmed, its saved text remains
available for review. The app won't retry it automatically. A late
confirmation removes only the exact message used, keeping any edits you
saved and other rows with the same text. A rejection alone does not prove
that an earlier attempt was unused.
Messages containing attachments or selected passages need a new turn.

Choose **… → Edit message** to take a waiting message out of the queue
and put it in the composer. Other queued messages can still run. Use
**Queue** or **Enter** to put the revision back beside its neighbors.
To undo the edit, use **Ctrl+Z** until the original text is back, then
press **Ctrl+Z** once more. Both actions restore your previous draft,
including its files, selection and passages. If the chat is now idle,
choose **Resume** when you're ready.

While editing a queued message, choose Cancel edit to discard your changes
and return to your previous draft, including its files, selected passages,
Plugins choice and caret. The original queued message returns beside its
surviving neighbors unless this window has already received confirmation
that it was used as steering. Cancel edit sends no message and does not
stop current work. An idle queue stays paused; choose Resume when ready.
You can cancel while offline, but this window may not yet know what another
window sent or used. Reconnect and review any saved-message notices before
choosing Resume. Ctrl+Z keeps its existing behavior: undo text changes first,
then press it once more when the original text is back.

A selected MCP server or project instruction file stays with your manual
draft. Editing a queued message temporarily hides those selections.
If you stop a resumed message, its text won't overwrite a draft that
contains only a server or instruction file.

In an empty composer, press **↑** to edit the last message still waiting.
If nothing is queued, **↑** cycles through the last 20 prompts sent in
this chat. Press **↓** to move toward newer prompts and back to an empty
composer. Recalled text leaves the current files and passages in place.
Typing ends history navigation. The history stays in this window.

Press **Ctrl+R** in Message or choose **Search sent prompts** beside Attach
to search this chat's last 20 prompts. Use the arrow keys and Enter to place
a result in the composer, then edit or send it yourself. Escape returns to
the unchanged draft and caret. Choosing a result preserves current attachments
and quoted passages, and **Ctrl+Z** restores the previous text. The search is
unavailable while editing a queued message.

Stop, a provider error, an incomplete answer or a disconnect pauses the
remaining messages. Choose **Resume** to continue with the model selected in
that chat. Check the last answer first. A lost connection can leave the last
request’s outcome uncertain. Reconnecting never sends waiting messages.
Plain-text waiting messages, their order and plugin choices can survive a
reload or restart, including after the current turn ends. Restoration waits
for saved conversation history to load, then leaves the queue paused. An
unfinished queue edit restores its last saved version. A waiting message
containing attachments or quoted passages is not saved across restart,
including its text.

A saved queued message that may have been sent or removed appears as a
reference in the queue. **Resume** and **Steer** wait until these references
are resolved. **Copy saved queued message** copies its text to the clipboard. After
the chat is idle, **Dismiss saved queued reference** removes that saved copy
without changing newer composer text. **Use as new message** requires an
empty composer, the current Plugins selector matching the choices shown on
the reference, and no separately saved composer message awaiting review.
It fills the composer as a new message;
press **Send** yourself. To keep different plugin choices, copy the text instead.
These controls never resolve an approval or stop current work.

Up to 64 chats can retain saved queues, with at most 16 saved messages per
chat, counting waiting messages and unresolved references together. The
waiting queue still holds eight.
Exceeding those limits or the shared storage size limit leaves the whole
draft and chat-settings snapshot unsaved. The last successfully saved
snapshot remains, but newer draft and settings changes are not saved.
Follow the saving notice: copy any text you want to keep before dismissing
references, or shorten or clear a draft, then retry saving. No older saved
message is silently evicted. If
another window owns the saved messages, reconnect before resuming or steering.

After a turn ends, plain follow-up text can survive a reload or restart without
sending it. Drafts with attachments, quoted passages, queued work or selected
MCP/project instructions are not included in this recovery. Archived chats
keep saved text until you explicitly restore the chat. Up to 64 idle messages
can be saved; the saving notice explains when the snapshot is too large.

If a saved message may already have been sent, it stays as a separate reference.
Choose **Copy saved message**, **Use as new message** or **Dismiss saved reference**.
Use as new message requires an empty, idle composer and only fills it; press
Send yourself. Newer composer text is never overwritten. While an uncertain
reference remains, a notice explains that newer composer text is not saved.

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

Choose **Bookmark turn** beside an original prompt, including failed or
textless turns. At any width, choose **View → Bookmarked turns…** or
**Bookmarked turns…** in the Command palette. The list shows bookmarks in
the current chat, with their conversation turn number and original prompt
(or **No message text**). Choose an entry, or focus it and press Enter, to
reveal that exact prompt immediately. This collapses an expanded draft and
reveals the conversation if Files covered it.

Opening the list, **Cancel** and **Escape** preserve your reading position,
focus and selection where still available. Choosing an entry navigates;
there is no return action. None of these actions sends a message or changes
your draft, attachments, quotes, queue or approval. A removed bookmark or
replaced turn stays in the list with an explanation when chosen; close and
reopen to refresh it. With no bookmarks, the list explains how to add one.

Bookmarks stay in this window while switching chats; switch back to see a
chat's marks again. Reloading or closing the window clears them. Choose
**Remove bookmark** beside the prompt to unmark it. In a wide chat, the
marker preview has the same control: focus a mark, press **Right** to reach
it, **Enter** to toggle it and **Escape** to return to the mark.

Hover over the small ring next to the model or focus it with Tab to check
context usage. It appears when Runvil knows the selected model's context
limit and supplies token usage. Each model response updates the ring,
including while you review a tool call. The values describe the latest
inference's prompt and completion as normalized by Runvil. They may be
reported or derived from incomplete provider metadata; they are not an
aggregate across the turn or conversation. Repeated prompts aren't added
together.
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

## Choose plugins for a chat

Open **Plugins** in the sidebar to browse installed names and versions. Select
a plugin to read its installed pack and tool summaries. These static catalogs
may differ from the tools available during a turn. Browsing creates no chat,
contacts no remote service and runs no tools. If details are unavailable,
**Retry** makes a fresh request; plugin selection remains usable.

**Use for this chat**, **All installed** and **None** apply immediately through
the same selection as the composer. Opening or closing the browser preserves
the draft, Files view and pending approvals.

Click **Plugins** beside the composer to choose the installed plugins offered
to the model. **All installed** is the default; **None** disables model tools,
including MCP discovery. An MCP plugin still needs a server selected through
the existing MCP control. Files browsing and previews remain available.

Saved unsent drafts retain their choice across restart. Submitted turns restore
their captured choice from history; a later unsent change on an already-used
chat stays in this window until the next send, like its model choice.
Each sent or queued message captures its choice; changing it leaves running
work and pending approvals intact.
A queued message with a different choice waits for its own turn instead of
being steered into the current one. Editing that queued message shows its
captured choice and restores the previous draft when the edit ends.

If a saved plugin is no longer installed, the chooser shows it so you can
uncheck it or explicitly choose All installed. Selecting plugins does not
approve their actions; the approval controls below still apply.

## Inspect a tool call

Plugins provide their own tool descriptions and permission requests. When a
plugin asks for consent, Assistant displays its action, target, and ordered
details in a common approval card. Review the supplied information and choose:

- **Allow once** to approve this permission request.
- **Allow remaining approvals for this turn** to approve this request and all
  later permission requests in the same turn. Other chats and future turns
  keep their existing approval settings.
- **Deny** to reject it and let the plugin report the outcome.
- **Disable approvals until restart** to approve this and other pending requests
  and automatically approve subsequent requests in every chat for this process.

The window indicates when approvals are disabled. This setting lives only in
memory. Restarting Assistant enables interactive review again. Plugins retain
responsibility for their behavior, restrictions, and enforcement in either mode.
A plugin determines whether an operation needs a permission request.

After choosing the turn-only option, **Sending decision…** means the command
was sent. Wait for **Approvals allowed for this turn** to confirm the scope.
It ends when that turn finishes or stops. If the connection drops, reconnect
and check that status in the turn's activity; the choice is never repeated
automatically. If the same request is still pending, review it and choose again
explicitly.

If saving approval for the rest of the turn fails, future requests are not
automatically allowed and the turn ends. The original approved operation may
already have run; inspect its activity before retrying. If the outcome remains
unclear, check the destination before repeating the operation. Historical text
saying **Remaining approvals were allowed for this turn** records a past choice;
restarting never restores that permission. The existing process-wide disabled
mode remains independent of a turn-only choice.

To review tool requests again without restarting, choose **Enable approvals**
in the **Approvals disabled** banner. Finish or stop every running chat first.
Plain or attached drafts and paused queues can stay in place. After clicking,
the button shows **Enabling approvals…** while waiting for confirmation; the
banner disappears when the server confirms review is enabled. If another chat
started first, finish or stop it and choose **Enable approvals** again. If the
connection drops, reconnect to see the current mode; the request is never sent
again automatically. Enabling review affects future requests and does not undo
earlier actions.

Permission questions and tool progress belong to the running turn. Reloading
reconstructs retained activity and the original pending question. A single tool
may ask successive questions, each with its own identity. Stop cancels pending
work. Losing a required reviewer denies its unanswered question.

Tool progress is shown separately from the final result. Expand the activity to
inspect returned output. A stopped or failed operation may already have affected
its destination; check the reported outcome before requesting another attempt.
Reconnecting restores retained activity without repeating the tool call.

For large results, Assistant bounds the excerpt sent to the model and retains
the full returned output for inspection. The turn also has bounded tool-call,
error, and output budgets. A new turn starts with a fresh budget.

The linked plugins are STD for file operations, Web for online operations,
Terminal for sandboxed shell execution (currently linked behind progressive
discovery while native workspace grants remain pending), and MCP for the
selected server. Available tools come from each plugin's rendered
catalog. Ask for the file or web operation you need, then review any permission
request the plugin supplies. File browsing and previews in the Files panel are
local application interactions independent of a model tool call.

Enabled STD and Web tools are advertised directly. Other enabled Plugins use
Runvil's dynamic discovery tools. Discovery never grants permission, and both
discovery and execution count toward the turn's tool-call budget. Activity
names the model's `CallDynamicTool` request; permission cards describe the
actual operation and arguments supplied by the target Plugin.

## Plugin lifetime

Runvil Host owns plugin installations and attachments. Each conversation keeps
its reusable local packs across turns with the same plugin selection, Stop,
and reconnect. A successful selection change prepares the next turn's packs;
existing turns retain their captured resources. A failed selection leaves the
previous packs usable. MCP resources remain conversation-owned; deselecting
that plugin suppresses new discovery, offers and calls, without promising to
terminate an existing connection. Runvil retains each pack's underlying
execution scope. Each turn supplies workspace resources and tool offers. Individual calls
borrow their resources and generic consent/progress callbacks. Dropping the
last live reference releases the underlying plugin resources.

The selected project is exposed through the turn's workspace configuration.
Text attachments use fresh copies for each turn. The composer and Files panel
perform local lookups independently of model invocation.

## Build on Windows

Install stable Rust with the MSVC toolchain, Visual Studio C++ build tools,
WebView2 and Node.js 24. From the repository root run

```powershell
npm ci --prefix ui --ignore-scripts
cargo run --locked
```

Cargo builds and embeds the TypeScript UI. The executable starts its own
loopback server and opens a Tauri window. Run `cargo build --locked --release`
to produce `target/release/rv-assistant.exe`. Node.js is only needed to build.

For a local portable build, run `.\tools\build-portable.ps1` after installing
the UI dependencies. It creates `target/runvil-assistant-windows.zip`,
extracts the single executable into an isolated directory, verifies that
it uses the Windows GUI subsystem and runs every desktop scenario. Use the ZIP
after the script reports that verification passed.

## Rust responsibilities

`assistant-inference` owns model discovery and selection, validates a turn's
settings, and requests responses through the local Runvil daemon's gateway
broker without reading raw provider API keys. Its `ModelSession` provides
public text previews, a bounded request deadline and safe errors. `assistant-chat` owns conversation history and the repeated
model/tool loop using Core context and tool primitives.

`assistant-plugins` owns turn workspaces and generic tool dispatch.
`assistant-mcp` adapts the selected server and chat lifetime to Core's linked
MCP plugin. Core owns the MCP transport, connections, discovery cache and
permission enforcement; the adapter supplies configuration and UI-safe errors.

`assistant-journal` records and recovers Assistant turns through Core's journal.
It owns transcript encoding and runs synchronous storage off the async executor.
`assistant-threads` owns live tasks, Stop, approvals and subscriptions. Recovering
stored history never repeats a tool operation. This development update uses a
fresh conversation store; it does not migrate older Core journal files.

`assistant-server` translates window requests and uses Core's keyed scheduler
for cancellable model discovery and file/plugin inspection. It calls inference
and plugin services directly, without routing unrelated operations through chat.

## Where UI behavior lives

`ui/src/app.ts` connects the client shell, active chat and area subdirectories (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/` and `transcript/`). For
example, clicking Send and pressing Enter use the same decisions in
`composer/composer-actions.ts`. The editor and file controls apply those decisions.
When Delete is unconfirmed you can still preview an attachment, but
you cannot remove it or move pasted text into the locked draft.

`turns/turn-controller.ts` submits and reconnects a turn. `turns/pending-turn.ts`
renders it, and `chats/chat-history.ts` renders journal history without creating
active work or approval callbacks. `chats/draft-storage.ts` projects unsent chats,
recoverable text and cosmetic chat settings into the existing workspace snapshot. `chats/chat-list.ts`
retains unseen names and pins while history loads. `composer/idle-drafts.ts` reconciles
saved follow-up text with submission receipts and exact public input, keeping
uncertain references separate from the composer. `composer/queued-drafts.ts` retains
waiting text and uncertain submissions separately from the eight visible
waiting rows. `composer/conversation-recovery.ts` loads both text owners before the
first save and forwards exact input evidence. `composer/follow-ups.ts` owns queued
edits, ordering and steering; `turns/turn-controller.ts` preserves captured queue
identities when sending. The queue view renders rows and explicit reference
controls, while `composer/follow-up-sync.ts` sends recoverable text to Rust.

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
The UI check verifies that every handwritten TypeScript module declares its
`Scope` and `Excludes` boundary at the top of the file (`ui/src/AGENTS.md`).
Rust generates `protocol.ts`, which is excluded from this check.
The linter checks exported function signatures. The TypeScript compiler
checks every generated server event kind has a matching runtime decoder.

Desktop UI tests run locally. Before committing a UI change, run the desktop
suites that cover it with `ASSISTANT_TEST_HIDDEN=1`, alongside the checks
required by [AGENTS.md](AGENTS.md). For example, `paste`
checks long clipboard text, `files` checks on-request sharing,
`reload` covers webview recovery between two tool reviews and during completion,
`queued-drafts` checks paused restart, stale saved rows and explicit uncertain-message review,
`queue-authority` checks queued sending and steering on both sides of an editor-window handoff,
`live-context` checks the context ring through approvals, reconnect and Stop,
`input-limit` retries an oversized message and its file on a larger model,
`large-output` compares complete tool output with the excerpt in model history,
`tool-budget` checks the last tool result and the next turn,
`steer` checks in-turn instructions, approval order, Stop and replay,
`mcp` checks server selection, catalog reuse across Stop and fresh approvals,
`project-instructions` checks the reviewed copy, tool isolation and follow-ups,
`go-to-line` checks source navigation, cancellation and narrow windows,
`file-scroll` checks tab positions, source/rendered toggles and fresh project reads,
`find-selection` checks selected text and query ownership through the quote toolbar,
`diff-preview` checks numbered changes, literal fallback, Find and source copy,
`model-tools` checks compatible defaults during a tool call and its follow-up,
`catalog-reconnect` checks deployment limits and effort after a dropped socket,
`effort-refresh` checks drafts and reasoning choices during provider updates,
`delete-ack` and `draft-identity` cover lost confirmations, identical drafts
and reload after the first Send,
`archive` checks explicit restore, restart, search and saving failure;
`archive-authority` checks that streaming and pending approvals reject archive changes,
`chat-settings` checks completed names, pins, original labels and Archive across restart,
`queue-effort` checks Stop and Resume when a level disappears,
`image-copy` checks the clipboard at different zoom levels,
`image-order` checks keyboard movement, exact sent order and unchanged text editing,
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
launches keep their usual behavior.

Run `npm test --prefix ui` without names for the full desktop suite, or pass
suite names or an area directory (such as `files` or `composer/`).
Use the full suite for shared test infrastructure changes or when coverage is unclear.
Put new independent gestures in `ui/test/<area>/<name>.test.mjs` using the shared
session in `ui/test/desktop.mjs` (or at `ui/test/` root for whole-window journeys).
The runner picks these up automatically. Keep the smoke test small.

GitHub Actions runs headless UI type, lint and unit checks; Rust formatting,
dependency-boundary, Clippy and test checks; and application builds on the
self-hosted `runvil` Windows runner group (external fork pull requests require
maintainer approval before running). Required desktop verification and
real-model turns stay local. Local portable packaging also runs the full desktop
suite against the extracted ZIP.

For a supplemental desktop check, a maintainer can open **Actions → Trusted UI
smoke → Run workflow**, select **master**, and start the run. The dedicated
`runvil-assistant-ui` organization runner group must allow only this repository
and `cppalliance/runvil-assistant/.github/workflows/ui-smoke.yml@refs/heads/master`.
The workflow accepts no inputs and checks out the dispatch's exact commit.
Other branches are rejected; public pull requests never run this desktop check.
Keep the standard `GHA` Windows account signed in with its interactive runner
running. The job checks that account and session before building and running
the hidden `smoke` scenario with fixtures. No real model or external artifact
is used, and this optional diagnostic does not replace local UI verification.

The desktop test uses the debug executable, disposable WebView2 profiles
and isolated settings and draft directories. It closes and opens the app.
The Rust integration test starts a real server and checks the embedded assets,
the WebSocket handshake, the per-launch window credential, origin restrictions
and shutdown. The desktop test sends messages through the Runvil client to a
loopback fixture with a temporary credentials directory.

### Diagnose tool dispatch with a local model

Before committing changes affecting inference, tools, consent or their
integration, [AGENTS.md](AGENTS.md) requires two local real-model turns through
the integrated desktop: an ordinary call and a denial or recovery. Run them
with `ASSISTANT_TEST_HIDDEN=1` and the configured selector below. Keep the
feature uncommitted if the model is unavailable or required verification fails.

For these checks or manual troubleshooting, run without a selector to choose
the best available Unsloth model automatically (preferring a loaded model with
a reported context window, then the largest chat model, and falling back to
`cheapseek/cheapseek` when configured and Unsloth is unavailable). You can also
pass an exact Runvil selector explicitly; use `--select` to choose it in the
disposable desktop profile without changing the global default.

```powershell
npm run test:live --prefix ui
```

For two turns covering queue recovery, use
`node ui/test/live/live-queue.mjs` (or pass `<selector> --select`).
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
recovery from a missing file, Grep and a declined read. An unexpected
request stops that scenario before approval. A different model response
alone does not establish a bug. Reproduce the event sequence with a
fixture before changing the harness.

The Rust protocol test compares the generated TypeScript declarations to
`ui/src/protocol.ts`. After editing the Rust message types, set
`UPDATE_ASSISTANT_TYPES=1` for `cargo test --locked -p assistant-protocol
frontend_contract_is_current` and update the runtime validator.
