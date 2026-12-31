# Assistant UI client

Build `ui/` as a portable client that talks to a selected host exclusively through `src/protocol.ts` and `src/transport/socket-events.ts` over a replaceable transport. A desktop window, tablet or phone is a client; conversations, journals, projects, files, models, plugins and tool execution live on the connected host.

- **Separate host state from client-device state.** Conversations, drafts, read marks, projects, `/project/...` paths and model/plugin catalogs belong to the host. Window chrome, zoom, fullscreen, device notifications, local file exports and clipboard belong to the client device. (`Appearance` inside `Drafts` is legacy local-profile coupling; keep new client-device preferences local to `src/shell/` rather than expanding host `Drafts`.)
- **Isolate native hooks.** Only `src/shell/` may import `@tauri-apps/*` (enforced by ESLint). Guard every native capability so the client degrades cleanly on mobile, web or hidden test harnesses.
- **Keep sessions retargetable.** Avoid module-level singletons that bind state permanently to one `window.location` or prevent tearing down one host session to open another.
- **Enforce explicit module scopes and single-stylesheet CSS.** Follow `src/AGENTS.md` on every TypeScript edit: start every handwritten TypeScript file with `// Scope:` and `// Excludes:` lines (verified by `unit/check-scope.mjs`), keep cohesive state machines in one file without artificial line-count splits, validate untrusted frames with Zod in `src/transport/socket-events.ts`, and never add barrel `index.ts` files or `utils/` grab-bags. Keep all CSS in `src/app.css` inside `@layer reset, theme, shell, chat` with custom-property tokens from one source of truth.

## Area map and shared-helper hierarchy

| Area | Owns | Cross-area primitives hosted here |
| --- | --- | --- |
| `transport/` | WebSocket lifecycle, Zod wire decoding (`socket-events.ts`), connection status | - |
| `shell/` | Window chrome, menus, shortcuts, palette, clipboard/answer actions, save-text, settings | `element.ts`, `search.ts`, `menus.ts`, `clipboard.ts` |
| `transcript/` | Rendered turn DOM, Markdown/snippets, in-view Find (`#transcript` and `#file-viewer`), turn bookmarks/jumps | `conversation-copy.ts`, `find.ts` |
| `turns/` | Live/historical reply display (`pending-turn.ts`), approvals, Stop, activity, session recovery keys | `turn-recovery.ts` |
| `models/` | Model/effort pickers, context ring, token/tool budgets, plugin browser/picker, per-turn MCP picker | `numeric-limit.ts` |
| `files/` | Files panel, tabs/snapshots, diff/Markdown preview, sidebar project groups/pins/renames, `@` search | `file-snapshot.ts`, `project-reference.ts` |
| `composer/` | Prompt editor, attachments/images, quotes, queues, chat instructions, `composer-files.ts` wiring | `composer-menu.ts` |
| `chats/` | Sidebar chat list, chat search/preview, archive, delete, duplicate draft, read state, draft storage | `chat.ts`, `removal.ts` |

## Where files belong in `ui/src/`

Put feature TypeScript modules inside the owning `ui/src/<area>/` subdirectory, governed by `ui/src/AGENTS.md` and each area's under-80-word `AGENTS.md`.

**When NOT to put a file in `ui/src/<area>/` (and where to put it instead):**
- Keep **only** `index.html`, `app.ts`, single-file `app.css`, and generated `protocol.ts` at `ui/src/` root.
- Never place feature logic or helpers in `ui/src/` root, and never create `common/` or `utils/`. Place a multi-area helper in the lowest area from the table above that owns its concept (`shell/` for generic DOM/menu/listbox controls, `transcript/` for public turn text and Find, `files/` for snapshots and `/project/...` references, `chats/` for `Chat`/`Workspace` records and confirmation dialogs).
- Never place tests or test stubs inside `ui/src/` (`crates/assistant-server/build.rs` watches `ui/src` and triggers Rust rebuilds); put fast in-memory tests in `ui/unit/` and real-window scenarios in `ui/test/`.
