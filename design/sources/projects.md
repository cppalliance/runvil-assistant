# Review an app and its documentation together

Attach the app and manual to one project. Start separate chats for fixing checkout and reviewing the manual. Both can use both folders, but the fix starts in the app repository and each chat keeps its own transcript.

Source: [Projects and chats](https://developers.openai.com/codex/projects).

## Documented behavior

Use a project for repeated work, multiple outputs or shared sources. Start each distinct outcome in a new chat within it. For a one-off request, choose New chat beside Recents in Codex. For a quick general answer on desktop, select ChatGPT, New chat and Instant in the message box, then select Codex to return. ChatGPT and Codex histories stay separate.

### Desktop folders and access

Projects lists both ChatGPT projects with shared context and local projects. A project can start without a folder. Open its menu, choose Edit project and use Add folder repeatedly for related folders. Every attached folder is available for search, reading and editing, subject to sandbox restrictions on commands, files and network. Use separate projects to limit each chat to one part of a repository. Remote projects support one folder.

Hover over a folder and choose Make primary. New chats start there. The primary folder supplies the default Git target and automatic discovery of `AGENTS.md`, skills and `config.toml`. Secondary folders remain available for file operations without that automatic discovery. Local environments define setup actions and frequent commands. Review can span attached repositories, but pull request and worktree actions target the primary repository. Starting in a worktree keeps the other folders attached.

To continue across devices with an approved folder, enable local computer access in the workspace, start a new cloud task and keep the host online and connected. Check available sources and tools on return. Sync transfers the conversation separately from folder access. The local folder stays on its host.

### Finding and organizing work

- Pin projects from the sidebar or Projects to keep them near the top. Pin frequently used chats above newer work. Pinning changes placement only. Rename chats by outcome.
- Search project names in Projects. Find chats by phrase or branch name using Search chats in the desktop sidebar. Its shortcut starts unassigned under Settings > Keyboard Shortcuts. Web uses Cmd or Ctrl + K.
- Archive a finished chat or use the desktop project menu's Archive chats for the group. Restore under Settings > Archived chats on desktop or Settings > Data Controls > Archived chats on web.
- Lock chat in the more menu applies only to eligible cloud chats, excluding local tasks and Codex conversations. Confirm and create or enter the account PIN. Locking hides the chat from history and search and removes it from its project, including instructions, files and memory. Other devices may display old content until refreshed. Projects > Locked chats plus PIN opens temporary access. Lock now ends it. Unlock chat restores ordinary history. Resetting a forgotten PIN permanently deletes locked chats and content protected solely by it.

### Where context comes from

- Web: start from Home and move a growing chat into a project, or start in a project and return under Chats. Project instructions, uploads and connected sources under Sources apply across chats. A web project uses supplied sources rather than a direct local folder.
- CLI: launch in the desired directory or use `-C` to override it. Use `/new` for another outcome and `/resume` or `codex resume` to restore a transcript and its recorded directory. Reads see today's working tree.
- IDE: choose the open folder or a root in a multi-root workspace. Return through Recent chats. Open files and selection inform the current turn. Both IDE and CLI use directories instead of the desktop Projects view. Keep lasting guidance in `AGENTS.md` or checked-in docs.
- Attach request-specific files or images in desktop and web chats, or images in the CLI. Plugins extend desktop, web and CLI actions. Desktop, CLI and IDE support configured MCP tools. Memory depends on availability, including the connected host for IDE use.

## Proposed Windows Runvil Assistant behavior

Tauri opens the Windows folder picker. The TypeScript SPA keeps the unsaved folder list and primary choice together until confirmation. Send one project revision through the loopback Axum WebSocket. The independent Rust harness validates folder identities, permissions and the primary selection before replacing the saved revision. Use Runvil inference, capability and plugin services, excluding both engine and harness crates even indirectly.

Keep the first folder primary until changed. Store each thread's starting directory separately from the project's current default. Label review changes by root and resolve actions against the thread's selected checkout. Recheck membership and actual file access before plugin dispatch. Removing a root stops subsequent access even from older threads. A file mention, pin or search hit selects context, never authority. Project-free chats start with an empty project scope. Keep cloud account operations outside the local project interface.

## Acceptance tests

1. Add app and manual, cancel editing, then reopen. The saved project is unchanged. Save both with app primary. Verify both appear in review, only app guidance loads automatically and creating a worktree preserves manual access.
2. Make manual primary. A new chat starts there. Resume the app chat after modifying a file externally. Its transcript and directory survive and a fresh read sees the edit. Detach app and retry the read. Block it until the user explicitly restores access.
3. Disconnect after saving a folder change. Reload the authoritative revision before retrying. Expect one attachment. If the drive is offline, keep the chat readable and identify the unavailable directory instead of redirecting Git to another root.
4. Pin a chat, search by branch, archive its project's chats and restore one. Verify its transcript, root permissions and independent pin state. A project-free chat must still request access to that folder.
