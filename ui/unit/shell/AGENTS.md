# unit/shell

Test client-device menus, shortcuts, command palette filtering, zoom, fullscreen, taskbar attention, clipboard, link handling, local text export and appearance state in memory. Leave native windowing and WebView2 focus checks to `ui/test/shell/`. Stub Tauri globals and verify graceful fallback when native hooks are absent or reject, cleaning up `globalThis` overrides after each test.
