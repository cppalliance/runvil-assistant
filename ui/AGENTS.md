# Assistant UI client

Build `ui/` as a portable client that talks to a selected host exclusively through `ui/src/protocol.ts` and `ui/src/transport/socket-events.ts` over a replaceable transport. A desktop window, tablet or phone is a client; conversations, journals, projects, files, models, plugins and tool execution live on the connected host.

- **Separate host state from client-device state.** Conversations, drafts, read marks, projects, `/project` paths and model/plugin catalogs belong to the host. Window chrome, zoom, fullscreen, device notifications, local file exports and clipboard belong to the client device. (`Appearance` inside `Drafts` is legacy local-profile coupling; keep new client-device preferences local to `ui/src/shell/` rather than expanding host `Drafts`.)
- **Isolate native hooks.** Only `ui/src/shell/` may import `@tauri-apps/*` (enforced by ESLint). Guard every native capability so the client degrades cleanly on mobile, web or hidden test harnesses.
- **Keep sessions retargetable.** Avoid module-level singletons that bind state permanently to one `window.location` or prevent tearing down one host session to open another.

## Package layout (`ui/`)

- `ui/src/`: Shipped browser TypeScript, single-file `ui/src/app.css` and `ui/src/index.html` (`crates/assistant-server/build.rs` watches `ui/src/` and triggers Rust rebuilds whenever it changes, so keep all tests and stubs out of `ui/src/`). Governed by `ui/src/AGENTS.md`.
- `ui/unit/`: Fast in-memory Node unit tests and area stubs, mirroring `ui/src/<area>/`. Governed by `ui/unit/AGENTS.md`.
- `ui/test/`: Real WebView2 desktop scenarios, containerized GTK checks (`ui/test/container/`) and real-model diagnostics (`ui/test/live/`), mirroring `ui/src/<area>/`. Governed by `ui/test/AGENTS.md`.

## Shared-helper hierarchy across areas

When a helper serves multiple areas in `ui/src/`, place it in the lowest area that owns its concept rather than creating `common/` or `utils/` directories:

| Area | Domain owned | Shared concepts hosted here |
| --- | --- | --- |
| `transport/` | Host WebSocket lifecycle, exhaustive wire decoding, connection status | Wire frame validation |
| `shell/` | Client-device chrome, menus, shortcuts, palette, clipboard, exports, settings | Generic DOM lookups, menus, searchable listboxes, clipboard/save notices |
| `transcript/` | Rendered turn DOM, Markdown and code blocks, in-view Find, turn navigation | Public turn/chat Markdown extraction, shared transcript and file Find |
| `turns/` | Live and historical turn display, approvals, Stop, activity, recovery keys | Session-storage recovery keys, reply and interrupted-answer rendering |
| `models/` | Model/effort pickers, context meter, token/tool limits, plugin and MCP pickers | Context usage projections |
| `files/` | Files panel, tabs, previews, sidebar project groups, **@** filename lookup | Immutable text/code snapshots, `/project` reference parsing and buttons |
| `composer/` | Prompt editor, attachments, quotes, queues, chat instructions, file/plugin wiring | Inline prompt trigger popovers, attachment and queue state |
| `chats/` | Conversation list, chat search, archive, delete, duplicate draft, read state | Core `Chat` and `Workspace` records, confirmation dialog state |
