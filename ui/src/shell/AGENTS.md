# shell

Owns client-device window chrome, zoom, fullscreen, attention cues, menus, command palette, global shortcuts, clipboard, external links, local exports, appearance, and shared DOM primitives. It refuses to own host conversations, projects, files, or turns. All native desktop capabilities stay isolated here behind availability checks so browser, mobile, and headless sessions degrade cleanly, keeping device preferences local to the client.
