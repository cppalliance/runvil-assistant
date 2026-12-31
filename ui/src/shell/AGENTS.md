# shell

Own client-device window chrome, zoom, fullscreen, attention signals, menus, command palette, global shortcut dispatch, clipboard/answer toolbars, external links, local text exports, appearance and shared DOM/listbox primitives (`element.ts`, `search.ts`). Leave host state to host-facing areas; keep new device preferences local rather than expanding host `Drafts`. Isolate all `@tauri-apps/*` imports here behind capability checks.
