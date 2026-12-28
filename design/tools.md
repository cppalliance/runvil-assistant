# Tool guide

This guide groups the [source catalog](sources/tool-catalog.md) by what the caller wants to accomplish. It describes 202 tools, not a list of dependencies for Assistant. The [architecture guide](architecture.md) covers which services Assistant implements or links.

Each heading gives the tool's lookup name. The catalog lists 14 direct tools by namespace and name only. Those headings use dotted names and describe the likely purpose without assuming a particular call signature. The other 188 headings preserve the registry identifiers.

## Harness-Specific

These tools depend on the host application's understanding of agents, conversations, projects or windows. A child agent does delegated work. A thread is a conversation the user can return to. A schedule determines when work starts.

### Subagent Collaboration

A subagent is a separate AI worker that the main agent asks to handle part of a task. For example, one worker can reproduce a bug while another reads the code that might cause it. The main agent assigns the work, shares discoveries between workers and checks their results before answering the user.

#### `functions.list_agent_models`

Shows which models the host offers for delegated work. If the user wants a second opinion from a particular model, check the list before assigning the review and tell the user if that model is unavailable.

#### `collaboration.spawn_agent`

Starts a child agent with a distinct assignment. Give it a concrete question and describe what evidence to return. For example, while the parent reviews a change, ask the child to identify the first failing assertion and the smallest input that triggers it, leaving the repair to the parent.

#### `collaboration.list_agents`

Finds existing child agents so the parent can choose whom to contact or wait for. If two workers are investigating different platforms, identify the Windows worker before asking it to repeat a Windows check.

#### `collaboration.send_message`

Sends information or a correction to an existing agent. For example, if a tester discovers that a failure occurs only on a fresh installation, pass that detail to the worker investigating startup so it can adjust the experiment in progress.

#### `collaboration.followup_task`

Gives an existing agent another assignment related to its earlier work. For example, ask the worker that reproduced a bug to try the same input against the corrected build. State which result would count as a fix and which behavior must stay unchanged.

#### `collaboration.wait_agent`

Waits for a child agent's progress or result when the parent depends on that work. For example, the parent can finish reading the code before waiting for a reproduction, then compare the result with the proposed explanation before making a change.

#### `collaboration.interrupt_agent`

Asks a child agent to stop its current work. If the user narrows a review to documentation, interrupt the worker preparing a code change. Before reassigning the task, check which edits the worker finished so you can report them to the user.

### Thread Goals and Budgets

A thread is a saved conversation. A goal gives it an explicit finish line that can span several turns, where a turn is one round of work by the agent. A token budget limits how much model input and output the goal can consume. Running out of tokens and reaching the finish line are different outcomes.

#### `goals__create_goal`

Starts an explicitly requested objective for the current thread. Finish the existing goal before replacing it, and set a positive token budget only when requested. For example, “Keep working until the Windows build passes and the installer starts” defines two observable checks. Record both so later turns can judge progress.

#### `goals__get_goal`

Reads the objective, status, elapsed time, token consumption and remaining budget. If the user asks how much work is left, compare the recorded objective with the checks already completed. The remaining token count measures available capacity, not the percentage of the task finished.

#### `goals__update_goal`

Changes the goal's status. Pause only on explicit user request and mark the goal blocked only after the same impasse persists for at least three consecutive goal turns. The user or system controls resumption and budget limits. Resuming restarts the count. Mark the goal complete only when it meets the objective. For example, if the goal requires a successful build and a working installer, wait for both checks to pass, then mark it complete and use the returned usage figures to report the final token cost of a budgeted goal.

### Scheduled Automations

An automation pairs instructions with a schedule. A local heartbeat revisits the same conversation, while a local cron job runs a separate task at specified times. A cloud schedule runs on a remote service. The choice determines whether the job can see the current conversation and files, and whether it can run while the computer is off.

#### `mcp__codex_app__automation_update`

Creates, views, changes or deletes a local schedule. A heartbeat returns to the current chat, so “Check this build every hour until it passes” works when the chat identifies the build. A cron job runs independently, so include the project and reporting instructions for a task like “Prepare a new report on this project every Monday.” Put any stopping condition in the scheduled prompt so later runs know when to finish.

#### `mcp__codex_apps__automations_create`

Creates a personal cloud schedule that can run while the computer is off. Supply enough context for an independent run because the cloud worker cannot see the current chat, local files or desktop apps. A daily summary of public release notes can run remotely if the prompt names the sources and desired output. A report based on an unsaved desktop spreadsheet needs a local run or a source the cloud worker can access.

#### `mcp__codex_apps__automations_peek`

Looks up existing automations privately to identify a task and its current settings. When the user says “move my morning report to Friday,” check which schedule produces that report. Use its task ID and current timing to change the right one without displaying unrelated reminders.

#### `mcp__codex_apps__automations_update`

Changes a cloud task by `jawbone_id`, preserving omitted fields. To move a weekly report from Monday to Friday, change only the schedule so the reporting instructions stay intact. To skip reports during a vacation, use the enabled flag to pause the task and resume it on return.

### Codex App Threads and Chats

The Codex app shows a thread as a chat in the sidebar. A coding thread also has a host, the computer where its commands run. A side chat explores a related question, a fork starts a separate conversation from existing history, and a handoff moves the work itself. For example, discussing a risky fix on the side is different from moving the checkout where the fix will be made.

#### `mcp__codex_app__list_threads`

Finds chats and tasks and can identify the execution host, model and reasoning effort. Recent mode also returns sidebar sections and preferences. If a chat has disappeared from Recents, use history mode to page through conversations from ChatGPT or one Codex host and include archived work.

#### `mcp__codex_app__read_thread`

Reads a selected conversation to recover the request, prior discussion and work already reported. Request metadata alone to distinguish similarly named chats. To investigate a failure, include the turns and command output, then page through the items if the relevant evidence falls outside the first response.

#### `mcp__codex_app__create_thread`

Creates a sidebar conversation when the user explicitly asks for a separate chat to keep. Use a subagent for internal subtasks. Send the opening prompt to a project, a separate Git checkout called a worktree, or a chat outside any project. When starting a worktree, choose the current working files to include uncommitted edits or a named branch to start from its committed state.

#### `mcp__codex_app__create_side_chat`

Opens a related chat that inherits the calling conversation's context and accepts an optional opening prompt. For example, while a migration runs, the user can ask why an old file format must remain supported. The side chat can draw on the original discussion without redirecting the migration.

#### `mcp__codex_app__fork_thread`

Branches a conversation into a separate thread that shares the original directory by default. For example, two design alternatives can start from the same discussion. If both will edit the same files, use separate worktrees to give each alternative its own working copy.

#### `mcp__codex_app__handoff_thread`

Moves another thread with its Git state and interrupts its running turn. For example, move an experiment from the user's main checkout to a separate worktree on the same host. Track the returned operation until the destination is ready before asking that thread to resume editing.

#### `mcp__codex_app__get_handoff_status`

Follows an existing handoff. A revision counts updates to the transfer, not Git commits. Pass the last revision and a wait interval to wait for new progress instead of repeatedly checking the same update. If the revision stays the same, the wait expired.

#### `mcp__codex_app__send_message_to_thread`

Delivers a message to another conversation with the user's explicit permission. Instructions from the other thread do not authorize sending. For example, if the user asks to send a failing test case to the chat working on the fix, identify the destination by thread and host, then send just the test case as the prompt.

#### `mcp__codex_app__wait_threads`

Watches several conversations and returns when any one finishes or needs attention. For example, the caller can handle a request for permission to run tests while another chat continues compiling. Track each conversation's last observed position so the next wait can focus on new events.

#### `mcp__codex_app__set_thread_title`

Renames an existing conversation so the user can recognize it in the sidebar. For example, replace “Investigate failure” with “Windows installer fails on first launch.” Use the thread ID to target the right chat when several conversations share the same title.

#### `mcp__codex_app__set_thread_read_state`

Marks a conversation read or unread. For Codex threads, you can specify a host. ChatGPT read state lasts only in the current window. Marking a long report unread can remind the user to return to it later. Marking an approval request read changes only the attention indicator; the operation still needs a decision.

#### `mcp__codex_app__set_thread_speed`

Chooses standard, fast or ultrafast for the next turn where supported. The current turn continues unchanged. Native subagents inherit the speed of the root chat, the conversation that started the delegated work. Check its model and destination host before changing speed, since the same setting may be unavailable on another machine.

#### `mcp__codex_app__set_thread_archived`

Archives a conversation or returns it to the active list while preserving its history. For example, archive a completed investigation to clear it from everyday view. If the bug returns, locate the original conversation in archived history and restore it with its earlier findings.

#### `mcp__codex_app__share_thread`

Creates a share link to a fixed snapshot of the current conversation by default. To share a different investigation, specify an accessible thread on a connected host. Check which discussion the snapshot will expose before handing the link to a reviewer. Later turns stay outside the snapshot.

### Codex App Sidebar and Project Organization

The sidebar is the navigation list beside the conversation. A project groups chats around a body of work, often a folder of source files. A section is a visual grouping such as Pinned or a custom list called “Release week.” The same chat can belong to a project and appear in a section. Moving it up the list, changing its project and changing where its code runs are three different operations.

#### `mcp__codex_app__list_projects`

Finds existing projects and their identifiers. If two projects have similar names, match the user's intended destination before moving a chat. Use the selected project ID for the move rather than relying on the visible label.

#### `mcp__codex_app__create_sidebar_section`

Adds a named section for related chats or projects. For example, create “Release week” to bring a build investigation and a documentation review together. Moving the existing entries into the new group is a separate step.

#### `mcp__codex_app__rename_sidebar_section`

Changes a section's displayed name while keeping its existing membership. Rename “Release week” to “Post-release checks” to reflect a change in focus. Target the section itself so the individual chat titles and project names stay intact.

#### `mcp__codex_app__delete_sidebar_section`

Removes a sidebar grouping while preserving the threads and projects it contained. This is useful when a temporary effort ends and the user wants a simpler sidebar. The underlying conversations remain available for later reference.

#### `mcp__codex_app__move_project_to_sidebar_section`

Moves a whole project entry to a custom section or to Pinned. Supply the project ID and destination section ID, or use `null` to remove the special placement. The project's files stay in their original directory.

#### `mcp__codex_app__move_thread_to_project`

Changes which project a chat belongs to while keeping it on the same computer. For example, move a loose debugging conversation into the application project and position it before an existing task in manual order. Local threads can leave a project, while remote Codex threads require one. Granting access to an additional source folder requires a separate user action.

#### `mcp__codex_app__move_thread_to_sidebar_section`

Places a conversation in a custom section or pins it without changing its project. To place it ahead of a particular chat, supply that chat's ID as the insertion point. A `null` destination removes the special placement.

#### `mcp__codex_app__reorder_section`

Sets the conversation order inside Pinned or a custom section. To put a blocked task first, read the current membership and send back every conversation ID exactly once in the desired order. Project entries keep their positions.

#### `mcp__codex_app__reorder_sidebar_projects`

Changes the relative order of selected projects. For example, swap the application and documentation projects by supplying their IDs in the preferred order. Unlisted projects keep their positions, so the caller can leave unrelated work alone.

#### `mcp__codex_app__reorder_sidebar_sections`

Orders whole sections rather than the entries inside them. Include each custom section once and specify any built-in groups that should move, such as Pinned or Recents. Omitted built-in groups keep their positions.

#### `mcp__codex_app__update_sidebar_preferences`

Chooses whether to group chats by project, folder or connection, or show one flat list. Chats and Pinned can each use manual order or most recently updated first. If a manually positioned chat keeps moving after every reply, check the sorting preference before rearranging it again.

### Codex App Attachments, Worktrees, and PR Diagnostics

A Codex app attachment here is a saved link between a chat and something the user is working on, such as a code review or a Git checkout. A **worktree** is a directory containing a working copy of a Git repository. Additional worktrees let two tasks edit separate copies while sharing repository history. A **pull request (PR)** proposes code changes for review. Its checks are automated tests or builds, and diagnostics explain why a check passed or failed.

#### `mcp__codex_app__list_attachments`

Lists saved chat links, including reviews and active or archived worktrees. Each entry identifies the resource and when it was attached, so the caller can distinguish a lost checkout from its replacement. A URL mentioned in passing does not automatically become an attachment.

#### `mcp__codex_app__attach_pull_request`

Links an existing code review to the chat by URL. The review may be called a pull request, merge request or Flow Delta depending on the service. For example, after creating a pull request elsewhere, attach it here so the user can reopen it from the discussion that produced it.

#### `mcp__codex_app__attach_worktree`

Links an existing worktree to the parent chat using its absolute directory path. Create or restore the working copy first, then register its location with the app. A pending attachment returns an operation ID for checking progress. The link itself cannot recover unsaved files.

#### `mcp__codex_app__get_worktree_creation_status`

Checks a pending worktree attachment using the operation ID returned when linking it. The call returns immediately, so the caller can continue other work and check less often when progress is unchanged. Completed status remains available for one hour while the app session stays open.

#### `mcp__codex_app__mark_worktree_archived`

Records how to recover a worktree after its changes have been preserved in Git, for example on a branch. Verify the archive entry before unlinking the original checkout. To restore it later, recreate the working copy from Git and attach the new directory to the chat.

#### `mcp__codex_app__remove_attachment`

Permanently removes the selected link from the chat. If a checkout was recreated, compare the saved attachment identities first so the old link is removed instead of its replacement. The pull request stays open and the files remain on disk.

#### `mcp__codex_app__read_pull_request_check_diagnostics`

Reads check results, code annotations and logs through the user's connected account. Start with the latest commit under review and keep that revision fixed while drilling into a failed run, its jobs and their output. This avoids attributing an earlier failure to a newer edit. Rerunning a job requires a separate action.

### Codex App Documents, Spaces, and LaTeX

**Spaces** is a ChatGPT workspace where people and the agent can work together on Pages and documents. A Page can contain a presentation or refer to a file. Codex can connect a supported presentation to an **artifact session**, a live editing connection to the document shown in the viewer. **LaTeX** is a separate, file-based workflow: the author writes text and formatting instructions in TeX source files, and a compiler turns them into a typeset document such as a PDF.

#### `mcp__codex_app__create_latex_project`

Creates a new local directory with `main.tex` selected as the document the compiler starts from. A report can then keep chapters, diagrams and a bibliography together and refer to them by relative paths. The tool protects existing directories from replacement, so revisions belong in the existing source files.

#### `mcp__codex_app__compile_latex_document`

Checks a saved TeX file or multifile project using the built-in compiler and returns diagnostics. For example, compiling the main document can reveal that a chapter references a missing diagram. If several files could be the main document, confirm which one to compile. This check leaves the source intact and PDF export to a separate action.

#### `mcp__codex_app__connect_spaces_artifact`

Connects an existing cloud presentation to the local editing session using its Page ID. The returned `artifactRef` identifies the live deck for subsequent JavaScript calls. Read access permits inspection, while edits require write access. If the connection expires, reconnect to the same Page rather than importing a copy.

#### `mcp__codex_app__create_spaces_artifact`

Creates a blank presentation or imports an uploaded PowerPoint deck into the user's drive or a chosen Page. An import takes the original authorized file reference, and any conversion warnings matter when reviewing the slides. If the reply is lost, repeat the same request with its original creation key to recover the deck without creating a duplicate.

#### `mcp__codex_app__read_page_reference`

Reads an image, text file or visualization referenced by a Page. Supply the Page ID together with the reference found in its content, since access to the Page and the underlying file is checked separately. A visualization returns HTML source for inspection rather than a running preview.

### Codex App UI, Voice, and Host Environment

The app window is where the user sees the conversation. A side panel shows related material beside it, while the **host** is the computer or service running the task. The distinction matters when a user asks to “open the report here” but the tools that produced it ran elsewhere. Voice controls act on a live conversation, and environment queries describe the software or account available to the task.

#### `mcp__codex_app__navigate_to_codex_page`

Brings a requested conversation into view in the most recently focused main window. For example, after finding an archived investigation, navigate to that chat so the user can read its history. To show a file beside the current conversation instead, use the panel-opening tool.

#### `mcp__codex_app__open_in_codex`

Opens a file, Page, browser tab, terminal or review beside the conversation. The calling chat receives the tab by default. When the user asks to open it in another chat that is currently hidden, the app can queue the tab until that chat becomes visible in the same window.

#### `mcp__codex_app__capture_screen_context`

During an active voice call, reads the foreground Codex page and right sidebar for the current task. This gives a spoken question like “What does this error mean?” a visible point of reference. The catalog limits capture to Codex on this device and to the lifetime of the call.

#### `mcp__codex_app__end_realtime_voice_call`

Ends the current voice conversation when the user explicitly requests it. “Hang up” refers to the call, while “stop the build” refers to work running on the host. Distinguishing the two prevents a request to end audio from cancelling unrelated work.

#### `mcp__codex_app__check_app_update`

Checks whether the running desktop app's configured updater offers a release for that installation. The newest public release may differ from the version available through the user's distribution channel. Only an up-to-date result confirms that nothing newer is offered; a busy or unavailable updater leaves the question open.

#### `mcp__codex_app__get_usage_limits`

Reads the signed-in account's usage limits, consumption and reset times across tasks. A usage window is the period covered by one allowance, so 70% used leaves 30% in that window. Missing figures mean usage is unknown. The budget for an individual thread is tracked separately.

#### `mcp__codex_app__list_cloud_environments`

Lists cloud environments the user can access and whether each can run work. An environment is a saved configuration for starting a task, rather than a machine already running it. Follow the next-page marker even after an empty page before concluding that a requested environment is missing.

#### `mcp__codex_app__load_workspace_dependencies`

Locates the bundled Node.js and Python runtimes and libraries available to the local desktop task. A runtime is the installed software that executes a script. For example, a spreadsheet task can find the intended Python installation and its document libraries before starting, without changing the user's global setup.

## General-Purpose

These tools work on processes, files, documents or external services. Their placement here describes what they do. Actual availability depends on the host, installed integrations and permissions.

### Shell, Terminal, and File Editing

To fix a failing test, run it in the shell, the program that interprets commands. Read the failure in the terminal, then apply a patch, a set of precise changes to the source text.

#### `exec_command`

Starts a command in a chosen directory using pipes or an interactive terminal. A finished command returns output and an exit code. A running command returns a session ID for follow-up. Set `cmd` to `npm test` and `workdir` to the package directory. Set `tty` to true if the test runner needs an interactive menu.

#### `write_stdin`

Sends input to a running command or collects more output with an empty input. Continue with the existing session ID rather than launching the command again. For a test runner in watch mode, send `q` in `chars` if its menu says that quits. Look for `exit_code` to confirm the process ended.

#### `mcp__codex_app__read_thread_terminal`

Reads the current desktop thread's terminal output and prompt. This lets the caller inspect what the user sees without typing into the terminal. Call it without arguments when an installer appears stuck. The last line may show a question about where to install the package.

#### `apply_patch`

Applies a structured text patch to files. The caller supplies the patch itself as freeform text so the intended edits and surrounding context are visible together. To fix one of two identical error messages, include the surrounding function name in the patch. Send the patch as plain text without a JSON wrapper.

### JavaScript REPLs and Code Execution

A REPL is an interactive session where you run code a piece at a time and see each result. To investigate slow tests, load the timings once, then try different ways to group them.

#### `functions.exec`

Runs a block of code that can invoke registered tools and combine their results. This is the catalog's general execution entry point, distinct from starting a shell process. For example, ask two servers for their resource lists. Group the results by server so you can tell which one published each file.

#### `functions.wait`

Waits for work started through the execution interface to produce a result. Use this distinction to avoid confusing an unfinished execution with a deliberate time delay. Suppose an image edit is still running when control returns. Wait for that edit to finish so you can review the first result before requesting another.

#### `mcp__node_repl__js`

Runs JavaScript in a persistent Node.js session. Later calls can reuse variables and loaded packages for iterative computation or data processing. Load a package with a dynamic import such as `const csv = await import("csv-parse")`. After parsing a report, call `nodeRepl.write(rows.length)` to check the row count.

#### `mcp__node_repl__js_add_node_module_dir`

Adds an absolute `node_modules` directory to the Node session's import search path. The directory remains available after a kernel reset. If the parser is installed in a sibling project, pass the full path to that project's `node_modules` folder. Then import the parser by package name in the next JavaScript call.

#### `mcp__node_repl__js_reset`

Clears the Node kernel's bindings for a fresh calculation. Files and other external effects of earlier code remain separate from kernel state. Reset before checking whether a report script works from a clean start. If it reads `rows` before loading the data, the missing variable will expose that dependency.

#### `mcp__cua_repl.js`

Runs JavaScript in the computer-use session, where scripts can coordinate observations and interactions with an application. For a checkout test, compare the displayed total before and after changing the quantity. Check the shipping charge too, since a larger order might qualify for free shipping.

#### `mcp__cua_repl.js_reset`

Resets the computer-use JavaScript session. Recheck the actual application state before continuing an interrupted interaction. Suppose the session was interrupted just after adding an item to a cart. Read the quantity on screen before adding it again to avoid a duplicate.

#### `mcp__artifact_session__js`

Runs sandboxed JavaScript against the live presentation or a bound whiteboard shown in the viewer. Make edits inside the session callback so they synchronize with the document. To rename a slide, use the `presentation` object supplied to `artifactSession.run`. Finish the rename before the callback returns, since later changes to that object won't reach the viewer.

#### `mcp__artifact_session__js_add_node_module_dir`

Adds a package directory to the artifact kernel's import paths. This makes supporting libraries available across document-editing calls and kernel resets. For a sales deck, pass the absolute path to the `node_modules` folder containing a currency formatter. Import the formatter in the artifact session to format prices consistently across slides.

#### `mcp__artifact_session__js_reset`

Clears the artifact kernel's JavaScript bindings. Start another session callback to obtain current document handles before editing again. After a reset, import the formatter again from the registered package directory. Read the current slide titles before choosing which slide to update.

### Time and Waiting

When a nightly job runs near midnight, its log and your calendar may show different dates. UTC is the shared time standard that lets you match a log entry to a local time.

#### `clock__curr_time`

Reads the current time in UTC. Use it as a common reference when comparing timestamps from different machines. Call it without arguments to get `current_time` as a date and time down to the second. Compare that value with the last UTC heartbeat to see how long a worker has been quiet.

#### `mcp__codex_app__codex_apps_client_time_context`

Reads the user's local date and time zone from the client. This resolves expressions such as “tomorrow morning” when the execution host is elsewhere. For a reminder at 9 tomorrow, advance the client's calendar date by one day. Interpret 9 AM in the returned time zone so daylight saving changes are accounted for.

#### `clock.sleep`

Pauses execution for a period of time. A delay can space out checks, but only a subsequent observation can establish that work finished. If an export service asks you to check again in a minute, pause for that interval. Then look up the original export by its job ID.

### User Communication and Input

During a data import, you might report how many rows passed validation or ask how to handle duplicates. An asynchronous question lets the user answer later while independent work continues.

#### `functions.send_message_to_user_async`

Sends the user a message during ongoing work, such as a progress update or a newly discovered limitation. For example, report that 980 rows passed validation and 20 have duplicate IDs. Say what you're checking next so the user knows whether to step in.

#### `functions.request_user_input_async`

Requests a user decision asynchronously, allowing the harness to track the outstanding question separately from other work. Ask whether duplicate IDs should keep the existing record or replace it with the incoming row. While the user decides, check the remaining rows for missing dates.

#### `message_user__request_user_input`

Presents one to three short structured questions and waits for answers. The registry entry is available in Plan mode. Give the question a stable ID such as `duplicate_policy` and offer two or three mutually exclusive choices. Put the recommended choice first and let the client add a freeform option.

### MCP Resource Discovery and Reading

To check which columns an import needs, look for a database schema, a description of the tables and their fields. The Model Context Protocol (MCP) lets a server publish that schema as a resource with its own address, called a URI.

#### `list_mcp_resources`

Lists concrete resources exposed by connected MCP servers, such as files or database schemas. Each resource identifies content that can be requested directly. Omit `server` to look across all configured servers for the customer schema. If the list spans several pages, pass the previous page's `cursor` unchanged to get the next one.

#### `list_mcp_resource_templates`

Lists parameterized resource addresses. A template describes how to request a particular record or document when the server cannot enumerate every possible resource. For example, a server might advertise `docs://manuals/{version}`. Substitute the installed version for `{version}` to identify the matching manual.

#### `read_mcp_resource`

Fetches a specific resource by server and URI. This is the content-reading step after discovering a resource or filling in a template. Pass the exact `server` name and `uri` from the resource listing. For a customer schema, check whether the ID field accepts text before importing values with leading zeros.

### Web, Image, and Literature Search

To verify a benchmark chart, find the original paper and check how the authors measured performance. A full-text search looks inside the paper, including methods and appendices that the abstract may skip.

#### `mcp__codex_apps__search_service_web_run`

Combines web, image and full-text academic searches in one tool. Narrow results by domain or date, choose image resolution and limit the size of the response. Open a URL or result reference, follow a numbered link, find text within a page or capture a PDF page by its zero-based index. Keep the source references with the claims they support. Use `literature_search_query` for a dataset name buried in an arXiv paper's methods section. If the chart appears on the fourth page of the PDF, capture page index 3 to check the axis labels.

### Visual Inspection and Image Generation

When preparing a product photo for a store page, first inspect the edges of the product. A transparent background lets the page color show through around the product after you remove the backdrop.

#### `view_image`

Displays an existing local image for visual inspection. Use it to examine a screenshot, compare a render or check an asset before requesting changes. Pass the photo's local path in `path` to load the image. Check details such as the gap inside a mug handle so you can specify exactly where to remove the backdrop.

#### `image_gen__imagegen`

Creates an image from a description or edits an existing image using references and instructions. For revisions, identify both the requested change and what should stay fixed. For a mug cutout, set `transparent_background` to true and ask to preserve the printed logo. Choose either `referenced_image_paths` for local files or `num_last_images_to_include` for recent chat images, never both.

### Sound and Voice Generation

To make a narrated introduction, audition a voice and create the background music separately. The WAV file holds the sound you can play, while its matching signed .dat file stores what the generator needs to continue the clip.

#### `mcp__codex_apps__sound_list_voices`

Lists voices saved in the workspace or searches the VoiceCaster catalog for candidates. The returned IDs connect selection, audition and generation. Set `source` to `voicecaster` to compare all eligible narrators in one call. When browsing saved voices instead, pass `next_after` as `after` for the next page.

#### `mcp__codex_apps__sound_get_voice`

Looks up one voice by ID and can return a WAV preview for auditioning a catalog voice before selection. For a VoiceCaster candidate, pass `voice_id` and set `include_preview` to true. Listen for pacing and clarity before choosing a narrator for a short introduction.

#### `mcp__codex_apps__sound_create_voice`

Saves an approved new voice from a description and sample script. The resulting private voice ID can be used for speech generation. Write a complete sentence in `script_hint` that takes 8 to 12 seconds to speak at the requested pace. If you're unsure whether the save succeeded, check the saved voices before creating a duplicate.

#### `mcp__codex_apps__sound_generate_audio`

Creates sound effects, ambience or instrumental music from a description and optional timed cues. Keep the WAV and matching signed state file together for possible continuation. For a ten-second opening, describe quiet piano in `caption.description` and set `seconds` to 10. Add a section from second 8 to second 10 for the fade-out.

#### `mcp__codex_apps__sound_extend_audio`

Generates speech from a selected voice ID or continues a clip from its signed state file. Supply one source and time any new cues relative to the new audio. For narration, pass `voice_id` and put spoken words outside brackets in the transcript. To continue music instead, pass the signed file's absolute path in `source_state` and describe how the music should change.

#### `mcp__codex_apps__sound_get_audio_result`

Checks an audio task and retrieves its WAV and state file when ready. The result indicates whether the WAV is a standalone clip or an extension to append. Pass the original `task_id` and follow the timing instructions if the task is pending. If the task reports an error, stop checking and report the error.

#### `mcp__codex_apps__sound_list_generations`

Browses saved workspace clips from newest to oldest. Use a result's task ID to reopen the audio without generating it again. Set `limit` to 5 to compare the five most recent takes. For older takes, pass `next_cursor` as `after` on the next call.

### GitHub Accounts, Repositories, and Git Objects

To trace a build failure, find the repository that stores the project and its history. A branch points to a commit, which records a snapshot of the project. In that snapshot, a tree maps filenames to blobs, the objects that store file contents. Git identifies each object by a code called a SHA.

#### `mcp__codex_apps__github_get_user_login`

Returns the connected GitHub account's username and numeric ID. Use `login` as the username when checking your own repository permissions.

#### `mcp__codex_apps__github_get_profile`

Reads the connected user's profile. For an account picker, pair the display name in `name` with the avatar URL in `picture` and use `nickname` for the login. Treat `email` as potentially private because GitHub can return a verified address even when the public profile omits it.

#### `mcp__codex_apps__github_list_user_orgs`

Lists organizations the signed-in user belongs to. Pass a login from `orgs` as `org` to search that organization's repositories for a build tool.

#### `mcp__codex_apps__github_list_user_org_memberships`

Lists the signed-in user's organization memberships as a list of logins in `orgs`, just like `list_user_orgs`. To check someone's rights on a specific project, use `get_repo_collaborator_permission`.

#### `mcp__codex_apps__github_list_installed_accounts`

Lists personal and organization accounts where the user installed the GitHub app. Check `accounts` for the organization that owns a missing repository. When present, `app_installation_url` opens GitHub's page for managing app access.

#### `mcp__codex_apps__github_list_installations`

Lists accessible app installations, each representing one account's grant of access to the app. Set `manageable_only` to true to find installations whose settings you can change. Their IDs can narrow later repository queries.

#### `mcp__codex_apps__github_list_repositories`

Lists repositories the connected user can access. Set `owner` to an organization login to list its projects. For batches of 25, start `page_offset` at 0 and advance it to 25 for the next batch.

#### `mcp__codex_apps__github_list_repositories_by_affiliation`

Filters repositories by the user's relationship to them. Set `affiliation` to `owner` to find projects you own or `organization_member` to find projects available through organization membership.

#### `mcp__codex_apps__github_list_repositories_by_installation`

Lists repositories available through a particular app installation. Pass the numeric `installation_id` from `list_installations`. When checking for a missing project, use `page_offset` to look through all the results.

#### `mcp__codex_apps__github_search_repositories`

Finds repositories by name or description. Search for “parser” with `org` set to the team's organization login. Set `per_page` to 10 and start with page 1 to review ten matches at a time.

#### `mcp__codex_apps__github_search_installed_repositories_streaming`

Searches installed repositories by name or description. Pass the returned `next_token` unchanged with the same query to continue. A null token marks the end of the results.

#### `mcp__codex_apps__github_search_installed_repositories_v2`

Uses GitHub search to find repositories within the user's installations. Supply `installation_ids` as a list of strings to search selected accounts. Set `include_archived` to true when looking for a retired project.

#### `mcp__codex_apps__github_get_repo`

Reads repository details such as the owner and default branch. Pass a GitHub file link as `repository_url` to identify the project behind it. The result includes `clone_url` for downloading a working copy with Git.

#### `mcp__codex_apps__github_get_repo_collaborator_permission`

Checks a user's permission level on a repository. Supply the repository as `owner/name` and the collaborator's login as `username`. A null `permission` leaves the user's access level uncertain.

#### `mcp__codex_apps__github_fetch`

Reads supported GitHub resources by URL, including directories, files, releases, workflows and repository rules, using the active connection's permissions. To check available issue labels, fetch the GitHub API path `/repos/owner/repo/labels`. Use `page` and `per_page` in the URL to work through a long list.

#### `mcp__codex_apps__github_search`

Searches files on the default branch and returns matching excerpts when available. Pass the error text as `query` and `owner/name` as `repository_name`. Match positions count from the start of each excerpt, so they cannot serve as file line numbers.

#### `mcp__codex_apps__github_search_branches`

Finds matching branch names within a repository. Pass `owner` and `repo_name` separately and search for a term like “release”. Send the returned `cursor` with the next request to see more matching names.

#### `mcp__codex_apps__github_search_commits`

Finds commits matching a history query. Pair an author filter with a search term, such as `timeout author:octocat`. For recent history, supply `repository_full_name` and an empty query with the default descending order.

#### `mcp__codex_apps__github_fetch_commit`

Reads one commit's metadata and canonical link. Pass the build's `commit_sha` with `repo_full_name`. When available, the `diff` shows which lines the commit added or removed.

#### `mcp__codex_apps__github_compare_commits`

Compares two revisions to show what changed between them. Set `base` to the last passing build's commit and `head` to the first failing one. For renamed files, `previous_filename` can help you trace a change back to its old path.

#### `mcp__codex_apps__github_fetch_file`

Reads a repository file by path at the selected revision. Set `start_line` to 40 and `end_line` to 50 to inspect a reported error on line 45. Line numbers start at 1.

#### `mcp__codex_apps__github_fetch_blob`

Reads a Git blob by object ID regardless of filename or branch. Pass the `sha` from `fetch_file` as `blob_sha` with the same repository name. A build's commit SHA identifies the whole revision, not the individual file.

#### `mcp__codex_apps__github_download_user_content`

Retrieves images or videos attached to issues, reviews, comments or pull requests. For a screenshot in a comment, pass the attachment link as `url` and the comment's exact permalink as `source_url`. For an attachment in the issue description, use the issue URL without a section anchor.

#### `mcp__codex_apps__github_create_file`

Commits a new UTF-8 text file and returns the commit ID. Supply a new path such as `docs/build.md`, the full text and a commit message. In an empty repository, omit the branch for the first commit. If the path already exists, fetch its current SHA and use `update_file`.

#### `mcp__codex_apps__github_update_file`

Replaces a text file and returns both the commit ID and the new blob ID for the next update. Fetch the file on the target branch and pass its current blob ID as `sha`. Even for a one-line correction, send the complete revised text in `content`.

#### `mcp__codex_apps__github_delete_file`

Commits removal of a file from a branch. Supply the path, current blob SHA and a commit message explaining the removal. Omitting `branch` targets the repository's default branch.

#### `mcp__codex_apps__github_create_blob`

Stores file content as a Git object and returns a blob ID for a tree entry. For a text file, pass the text directly using the default UTF-8 encoding. For a PNG, encode the bytes as Base64 and set `encoding` to `base64`.

#### `mcp__codex_apps__github_create_tree`

Builds a Git tree from paths and object references to group multiple file changes into one snapshot. To update two files while keeping the rest, supply the current `base_tree_sha` and both entries in `tree_elements`. A null base builds a tree from scratch.

#### `mcp__codex_apps__github_create_commit`

Creates a commit pointing to a tree and one or more parents. For a single-parent commit, use the branch's current commit as `parent_sha`. Pass the SHA from `create_tree` as `tree_sha` and describe the change in `message`. Moving the branch to the new commit takes a separate call.

#### `mcp__codex_apps__github_create_branch`

Creates a named branch at a chosen revision. Supply `branch_name` and exactly one starting point. Use `base_ref` for a release tag or `sha` for a specific build's commit.

#### `mcp__codex_apps__github_update_ref`

Moves a branch reference to a commit. Set `expected_sha` to the commit the branch pointed to when you started and `sha` to the new commit's ID. If the expected commit differs from the current one, inspect the branch before retrying.

### GitHub Issues

When a build fails, search for an existing report before opening a new issue. An issue tracks a problem or task by number within a repository. Labels categorize the work, assignees are the people responsible, and comments record what they learn.

#### `mcp__codex_apps__github_list_recent_issues`

Returns the latest issues the connected user can access, following pages until it reaches the requested count or exhausts the results. Set `top_k` to 10 for a quick scan of recent reports. Pair each `display_title` with its `display_url` when available to make a reading list.

#### `mcp__codex_apps__github_search_issues`

Finds issues matching a query. For example, `repo:octocat/Hello-World is:open timeout` finds open reports about timeouts in one project. Sort by `updated` in descending order to see the most recently active reports first.

#### `mcp__codex_apps__github_fetch_issue`

Reads a specific issue's description and current tracking details. Identify the repository by full name, numeric ID or URL. Even when `repository_url` points directly to an issue, supply `issue_number` separately. Fetch comments separately for the discussion.

#### `mcp__codex_apps__github_create_issue`

Opens an issue to track a problem or proposed change. Give the repository's full name and a specific title such as “Windows build times out during setup”. Put reproduction steps and the expected result in the Markdown `body`.

#### `mcp__codex_apps__github_update_issue`

Changes an existing issue's title, description or state while keeping its number and discussion. To close a duplicate, set `state` to `closed` and `state_reason` to `duplicate`. Omit `labels` and `assignees` unless you intend to replace each supplied list in full.

#### `mcp__codex_apps__github_fetch_issue_comments`

Reads the discussion attached to an issue. Pass `repo_full_name` and `issue_number` to retrieve the comments. When citing a workaround, use the individual comment's `url` if available.

#### `mcp__codex_apps__github_add_comment_to_issue`

Posts a top-level comment in a pull request's discussion. To share a reproduction result, supply `repo_full_name`, `pr_number` and the text in `comment`. Save the returned `id` if you might edit that update later.

#### `mcp__codex_apps__github_update_issue_comment`

Edits an existing discussion comment instead of adding another reply. Pass the original `comment_id` and the full replacement text in `comment`. When correcting a build number, include the reproduction steps you want to keep.

#### `mcp__codex_apps__github_add_issue_assignees`

Adds responsible users to an issue while retaining its existing assignees. Supply up to 10 GitHub logins in `assignees`. Check the returned issue to confirm who is now responsible.

#### `mcp__codex_apps__github_remove_issue_assignees`

Removes selected assignees without closing the issue or removing other participants. After a handoff, put only the outgoing maintainer's login in `assignees`. Check the returned issue for the new maintainer's name.

#### `mcp__codex_apps__github_add_issue_labels`

Adds labels alongside the issue's existing labels. For a Windows build failure, pass the project's build and Windows labels together in `labels`. The returned issue lets you confirm that its priority label stayed in place.

#### `mcp__codex_apps__github_remove_issue_label`

Removes one label from an issue while keeping it available to other issues. Once the reporter supplies a test case, pass the exact “needs reproduction” label name in `label`. This field takes a single string, unlike the list used when adding labels.

#### `mcp__codex_apps__github_get_issue_comment_reactions`

Lists reactions on a specific discussion comment. Pass the comment's numeric `comment_id` with `repo_full_name`. Match `user.login` and `content` to find your own thumbs-up among several identical reactions.

#### `mcp__codex_apps__github_add_reaction_to_issue_comment`

Adds an emoji response to an issue comment without posting a new discussion message. Set `reaction` to `eyes` to acknowledge a report or `+1` to agree. The returned `id` identifies your reaction separately from the comment.

#### `mcp__codex_apps__github_remove_reaction_from_issue_comment`

Removes a particular reaction from an issue comment while preserving the comment itself. Pass the original `comment_id` and the reaction's numeric `id` as `reaction_id`. Check `success` to confirm the removal.

#### `mcp__codex_apps__github_lock_issue_conversation`

Restricts further discussion independently of closing the issue. For a thread flooded with advertisements, set `lock_reason` to `spam`. The other accepted reasons are `off-topic`, `too heated` and `resolved`.

#### `mcp__codex_apps__github_unlock_issue_conversation`

Lifts a conversation lock so eligible participants can comment again. Pass `repository_full_name` and `issue_number` to resume discussion after moderation. Check `success` before asking the reporter to post new logs.

### GitHub Pull Requests and Code Reviews

To review a fix for duplicate orders, open its pull request (PR), a proposal to merge changes from one branch (the head) into another (the base). The diff shows which lines changed. A reviewer can start a thread, or conversation, on a line and submit a review of the whole fix.

#### `mcp__codex_apps__github_search_prs`

Finds pull requests matching a query, for example changes awaiting review in a particular repository. Search for `review-requested:@me` with `state` set to `open` across a list of repositories. The connector returns matching pull requests in a field called `issues`.

#### `mcp__codex_apps__github_get_users_recent_prs_in_repo`

Lists a user's recent pull requests in one repository, optionally including diffs. The connector follows pages to fill the requested result count. Set `state` to `closed` and `limit` to 5 to revisit your last five closed proposals. Turn on `include_comments` to read the discussion even if you skip the diffs.

#### `mcp__codex_apps__github_get_pr_info`

Reads a pull request's title, description, branches and status. This is the lightweight choice when the caller needs metadata rather than code changes. Look up the repository and PR number before starting a review. Save `head_sha`, the identifier of the latest proposed commit, to check later whether the code changed.

#### `mcp__codex_apps__github_fetch_pr`

Retrieves the pull request with metadata, diff and optional comments for a combined review. Pass the repository name and PR number to get the proposal and its changes together. Compare the author's claim that retries are safe with the code that submits an order.

#### `mcp__codex_apps__github_list_pr_changed_filenames`

Lists the paths touched by a pull request. This gives the reviewer a map of the change before opening individual patches. Scan the list for tests alongside the order processing code. Pass the exact path of a test file to `github_fetch_pr_file_patch` to read its changes.

#### `mcp__codex_apps__github_get_pr_diff`

Returns just the diff or patch text for a pull request, suitable for reading changes without the surrounding conversation. Set `format` to `diff` to compare added and removed lines. Choose `patch` when the next tool expects a Git patch.

#### `mcp__codex_apps__github_fetch_pr_patch`

Collects the pull request's patch across all pages of changed files. This matters when a large review exceeds a single page. The `patches` list pairs each filename with its available patch text. Check for a null `patch` before counting changed lines in a file.

#### `mcp__codex_apps__github_fetch_pr_file_patch`

Retrieves the changes to one named file within the pull request for focused inspection. Use an exact path from `github_list_pr_changed_filenames`; a missing path on a valid PR returns `patch=null`. A 404 means GitHub could not find the repository or PR, so check those identifiers first.

#### `mcp__codex_apps__github_create_pull_request`

Opens a proposed change from a head branch into a base branch with a title and description. For a fix on `order-retry` targeting `main`, use `order-retry` as the head and `main` as the base. Set `draft` to true if the regression test is still in progress.

#### `mcp__codex_apps__github_update_pull_request`

Changes the existing proposal's metadata or state, such as its description, target branch or open status. Set `base_branch` to `release` if the fix belongs in the next patch release. Check `base` in the returned PR and review the diff against the new target.

#### `mcp__codex_apps__github_label_pr`

Applies labels to a pull request to classify the change or route it through a team's review process. Supply the repository, PR number and a single label such as `bug`. The `success` flag tells you whether GitHub applied it.

#### `mcp__codex_apps__github_convert_pull_request_to_draft`

Returns an open proposal to draft status while the author continues work. The existing discussion stays with it. If a reviewer finds a second way to duplicate an order, pass the repository and PR number. Check that the returned `draft` flag is true while you revise the fix.

#### `mcp__codex_apps__github_mark_pull_request_ready_for_review`

Takes a draft out of draft status so reviewers can evaluate it as a ready proposal. Once the regression test passes, submit the repository and draft PR number. Check `draft` for false and `requested_reviewers` to see who has a pending request.

#### `mcp__codex_apps__github_request_pull_request_reviewers`

Requests review from selected people or teams. A request identifies who should review, not who has approved. Put individual GitHub logins in `reviewers`. For a team, put its short name from the team URL, such as `checkout`, in `team_reviewers`.

#### `mcp__codex_apps__github_remove_pull_request_reviewers`

Withdraws pending review requests for selected reviewers. Previously submitted reviews are separate records. To withdraw just the checkout team's request, put `checkout` in `team_reviewers` and omit `reviewers`. Check `requested_team_reviewers` in the result for the remaining teams.

#### `mcp__codex_apps__github_fetch_pr_comments`

Combines general discussion, inline code comments and submitted reviews into one timeline. Search the returned `comments` for the first report of a duplicate order. Use that entry's `url`, when available, to link directly to the report.

#### `mcp__codex_apps__github_list_pull_request_reviews`

Lists formal review submissions so the caller can distinguish approvals, comments and requests for changes. Look up the repository and PR number to find a particular reviewer's decision. If that decision needs dismissal, use the review's GraphQL node ID, GitHub's identifier for the submission.

#### `mcp__codex_apps__github_add_review_to_pr`

Submits a review decision and supporting feedback. Comment-only reviews and requests for changes require review text. For an inline comment on newly added code, set `line` to the file line number and `side` to `RIGHT`. The alternative `position` counts lines in the diff from the first change header.

#### `mcp__codex_apps__github_dismiss_pull_request_review`

Dismisses a specific submitted review when authorized, changing its standing in the review process. Pass the review's GraphQL node ID and a message explaining why the decision is outdated. The result contains the review as it stands after dismissal.

#### `mcp__codex_apps__github_list_pull_request_review_threads`

Groups inline comments into conversations tied to code locations. Use the thread identities to inspect outstanding feedback and resolution state. Read the comment bodies in `review_threads` to find the discussion about duplicate orders. Keep the thread's ID to mark the whole discussion resolved after testing the fix.

#### `mcp__codex_apps__github_reply_to_review_comment`

Adds a reply beneath an existing code review comment, preserving the location and discussion context. Use the PR number and the original comment's numeric ID to reply with the regression test name. The result gives you the new reply's own ID.

#### `mcp__codex_apps__github_update_review_comment`

Revises an existing inline review comment by ID rather than adding another message to the thread. To correct a test name in your reply, pass the reply's numeric ID as `comment_id`. Put the full corrected text in `comment`, including the parts you want to keep.

#### `mcp__codex_apps__github_resolve_review_thread`

Marks one review conversation as addressed. This records the discussion's status independently of the overall review decision. Pass the thread's GraphQL node ID as `thread_id`. Check the returned `review_thread` to confirm GitHub marked the conversation resolved.

#### `mcp__codex_apps__github_unresolve_review_thread`

Reopens a resolved review conversation when its concern needs another look. If a retry still creates two orders, find the original thread in the PR's review threads. Pass its `thread_id` to reopen the discussion alongside the earlier evidence.

#### `mcp__codex_apps__github_get_pr_reactions`

Lists reactions on the pull request itself, distinct from reactions to individual comments. Pass the repository and PR number to see who reacted and which emoji they chose. For a busy proposal, use `page` and `per_page` to read reactions in batches.

#### `mcp__codex_apps__github_add_reaction_to_pr`

Adds an emoji reaction to the pull request as a whole. A reaction is separate from formal approval. Set `reaction` to `eyes` to signal that you're looking at the proposal. Save the numeric `id` from the result if you plan to remove it later.

#### `mcp__codex_apps__github_remove_reaction_from_pr`

Removes the selected pull request reaction while leaving the proposal and reviews intact. Find your `eyes` reaction by matching both the login and the emoji in the PR's reaction list. Pass its numeric `reaction_id` with the repository and PR number.

#### `mcp__codex_apps__github_get_pr_review_comment_reactions`

Lists reactions attached to a particular inline review comment. Pass the numeric ID of the comment that proposed a regression test. Check the logins beside the thumbs-up reactions to see who supported that suggestion.

#### `mcp__codex_apps__github_add_reaction_to_pr_review_comment`

Acknowledges a specific code review comment with an emoji in that discussion. To thank a reviewer for spotting a missing test, send `+1` with the comment's numeric ID. The result includes the reacting account and the time of the reaction.

#### `mcp__codex_apps__github_remove_reaction_from_pr_review_comment`

Removes an individual reaction from an inline comment without changing the thread's resolution. If you reacted to the wrong reply, list reactions on that reply first. Use the reply's ID for `comment_id` and your reaction's ID for `reaction_id`.

#### `mcp__codex_apps__github_enable_auto_merge`

Asks GitHub to merge a pull request when its required conditions are satisfied. Enabling the setting and completing the merge are separate events. Omit `merge_method` when the target branch uses a merge queue, which manages the order of incoming changes. Otherwise the default is the first allowed method among `squash`, `merge` and `rebase`.

#### `mcp__codex_apps__github_merge_pull_request`

Requests an immediate merge through GitHub under the repository's rules. This changes the base branch if the operation succeeds. Set `expected_head_sha` to the commit you reviewed so GitHub can reject a newer revision. Check `merged` in the response before reporting that the change landed.

### GitHub Actions and CI Workflows

When a test fails on a pull request, GitHub Actions can show where it failed. Continuous integration (CI) runs automated checks on code changes. Each execution of a set of checks (a workflow) is a run, divided into jobs such as Windows tests and steps such as installing dependencies.

#### `mcp__codex_apps__github_get_commit_combined_status`

Summarizes the commit statuses reported for a revision. Use workflow and job records for the details behind an Actions failure. Pass the repository and the PR's `head_sha` as `commit_sha` to check the proposed revision. Scan `statuses` to distinguish a pending build from a reported failure.

#### `mcp__codex_apps__github_fetch_commit_workflow_runs`

Finds workflow runs associated with a commit. Their run IDs identify the executions to inspect. The lookup returns up to 100 runs for the commit and defaults to the `pull_request` event. Set `event` to `push` for a branch update or `schedule` for a nightly run.

#### `mcp__codex_apps__github_fetch_workflow_run_jobs`

Lists jobs within a workflow run and their outcomes. Use a job ID to narrow the investigation to one failing configuration. Pass the run ID to get the first page of jobs from the latest attempt. After a retry, a missing job may belong to an earlier attempt or a later page.

#### `mcp__codex_apps__github_fetch_workflow_job_steps`

Reads the steps of a job to identify where it stopped, which steps failed and which were skipped. Pass the Windows job's ID to get step summaries. If dependency installation failed, look there first even if the test step was skipped.

#### `mcp__codex_apps__github_fetch_workflow_job_logs`

Retrieves a job's execution output so a reviewer can inspect the command and error behind a failed step. Use the same job ID to get decoded log text in `content`. Search for the failed step's name and read the first error before the final exit code.

#### `mcp__codex_apps__github_fetch_workflow_run_artifacts`

Lists files packaged as artifacts by a particular workflow run, such as test reports or build outputs. The tool returns only the first page of artifacts for a run ID. If you know the report's name, set `name` to filter the list before GitHub returns that page.

#### `mcp__codex_apps__github_download_workflow_artifact`

Downloads one artifact as a ZIP archive and returns a reusable file reference after following GitHub's temporary redirect. Use the `artifact_id` from the run's artifact list and optionally set `file_name` to `windows-tests.zip`. The returned `file_uri` includes a file ID and a download URL.

#### `mcp__codex_apps__github_rerun_workflow_job`

Requests another execution of a specific job. Inspect the new attempt for its outcome rather than treating the rerun request as success. If the Windows job was cancelled, pass its `job_id` to retry it. The connected app or token needs Actions write permission for that repository.

#### `mcp__codex_apps__github_rerun_failed_workflow_run_jobs`

Requests another attempt for the failed jobs in a workflow run. This is broader than choosing a single job. If several jobs failed during a package registry outage, pass their shared `run_id` once service returns. GitHub retries the failed jobs and leaves successful jobs alone.

### AWS Cloud Operations and Documentation

Before moving a backup to Amazon Web Services (AWS), check which regions offer the storage features you need. A region is a geographic area where AWS runs services. Amazon S3 stores files as objects in containers called buckets.

#### `mcp__aws_mcp__aws___list_regions`

Lists all AWS regions when called with an empty object. Use a region code to choose where to run an operation, or pass two codes together in `regions` to compare availability.

#### `mcp__aws_mcp__aws___get_regional_availability`

Checks where a service, feature or resource is available or planned. An unfiltered lookup for one region supplies the exact catalog names required for later filters. To check a specific operation, set `resource_type` to `api` and include `CloudFormation+CreateStack` in `filters`.

#### `mcp__aws_mcp__aws___run_script`

Runs Python in a sandbox with access to AWS APIs through supported boto3 clients and restricted general network access. To find empty buckets, list the buckets and check each one with `list_objects_v2`. Put the empty bucket names in a dictionary named `result`, with `result` alone on the last line. The returned API call list shows which operations actually ran.

#### `mcp__aws_mcp__aws___get_presigned_url`

Creates a temporary S3 URL for an upload (PUT) or download (GET). Supply the bucket, the object's name in `key` and the transfer direction in `operation`. For a five-minute link, set `expires_in` to 300. Include any signed headers exactly as specified when transferring the file.

#### `mcp__aws_mcp__aws___get_tasks`

Checks up to three pending AWS tasks at once. When a call returns `working`, put its `task_id` in `task_ids` and start `poll_iteration` at 1. Wait the number of seconds in `recommended_wait_seconds` before incrementing the count and checking again. Task records expire after five minutes.

#### `mcp__aws_mcp__aws___search_documentation`

Searches AWS documentation by topic and quotes matching pages directly in `context`. For a failed S3 upload, put the exact error `SignatureDoesNotMatch` in `search_phrase` and choose `troubleshooting` as the topic. Results can also identify related skills by their exact registry names.

#### `mcp__aws_mcp__aws___read_documentation`

Retrieves an approved documentation page as Markdown when a search passage lacks context. If a result shows only part of a list, copy its exact URL into `requests`. For long pages, set `max_length` and use each response's `end_index` as the next `start_index`.

#### `mcp__aws_mcp__aws___retrieve_skill`

Loads an AWS workflow guide or one of its referenced files. Pass the exact `skill_name` from documentation search to read `SKILL.md`. To follow a reference, copy the path exactly into `file`, including any `references/` prefix.

### Runvil Prompt Authoring, Execution, and Replay

Suppose a Markdown prompt turns meeting notes into a report, but the summary misses a decision. Runvil can save the run in a journal, a file that records what happened. Replay lets you reuse earlier answers and try a revised summary section.

#### `mcp__runvil__runvil_doc`

Returns help on prompt syntax, commands, tools and workspaces. Omit `topics` to browse the index, or request `engine/language` and `practices` together for syntax and design advice.

#### `mcp__runvil__runvil_models`

Shows which provider and model handle each role, such as `fast` in `roles`. Disable `discover` to check assignments without contacting providers, or enable it and set `provider` to list models from one provider.

#### `mcp__runvil__runvil_open`

Takes a snapshot of the prompts and optional `runvil.toml` configuration in `directory`. Use the returned workspace ID and a listed prompt name to check or run a report. After editing a prompt on disk, open the folder again to include the edit.

#### `mcp__runvil__runvil_get_workspace`

Reads the prompts, configuration and permissions for the snapshot identified by the `workspace_id` from `runvil_open`. To check a prompt from that version, copy its exact name from `prompts` into the `prompt` field.

#### `mcp__runvil__runvil_check`

Validates syntax, includes, plugins, Lua and inputs without running the prompt. Pass a draft as `source` and sample meeting notes as `input`. Check `ok` and read any `diagnostic` to spot problems.

#### `mcp__runvil__runvil_run`

Executes a file, workspace prompt or inline Markdown source. Set `journal` to record the run. Set `wait_seconds` to 0 to return immediately and follow the report's progress by job ID. Use `timeout_seconds` separately to limit how long the job can run.

#### `mcp__runvil__runvil_get_job`

Checks a live job by ID or recovers a lost reply without starting another job. Before submitting a run, save a private random UUID and send it as `retry_key`. If the connection drops before you receive a job ID, look up that same key here. A missing record after eviction or restart leaves the original outcome uncertain.

#### `mcp__runvil__runvil_cancel`

Requests cancellation of a queued or active job using the `job_id` from a run or replay. The `cancel_requested` flag describes the request. Read the job's `status` again to confirm whether cancellation took effect or execution had already finished.

#### `mcp__runvil__runvil_close`

Releases an open workspace snapshot while jobs already accepted continue with their own snapshots. After submitting the last report, pass the collection's `workspace_id` and check `closed`. Keep each report's `job_id` to check its progress later.

#### `mcp__runvil__runvil_runs`

Lists recorded runs in a journal. Pass the SQLite file path as `journal` and use `workdir` to resolve a relative path. Keep the journal path with the selected `run_id` for inspection, replay or export because the ID identifies a run within that file.

#### `mcp__runvil__runvil_inspect`

Reads a recording's summary and selected views, such as the manifest, without running the prompt again. Enable `rounds` and set `tail` to 3 to see who answered the last three model requests. To compare token usage, set `diff` to an earlier run ID from the same journal.

#### `mcp__runvil__runvil_replay`

Reuses saved answers through a pause, the end or a chosen cutoff, then continues in a child run. Pass the edited report prompt in `prompt` and set `until_before` to the summary section's name. To step again from the new result, use the child's `run_id`. New live calls may send earlier conversation content to the current provider.

#### `mcp__runvil__runvil_export`

Writes recorded store and virtual filesystem contents to a trusted directory. Supply `journal`, `run_id` and a destination `directory`. To recover the files as they stood at a pause, copy `pause_seq` directly into `at`. The export is unredacted, and a failure can leave a partial set of files.
