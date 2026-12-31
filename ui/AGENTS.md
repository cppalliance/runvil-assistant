# Assistant UI

Client trees implement and verify the portable interface for a connected host. Shipped source and stylesheets, in-memory unit tests, and window integration suites live in separate subdirectories, while package manifests, build scripts, and lint configuration stay at this root. Cross-area code and styles go into the lowest owning feature area, keeping tests outside shipped source so server builds stay fast.

- Treat every window, browser, or mobile view as a replaceable client talking to a selected host through validated wire contracts.
- Keep host state (conversations, drafts, read marks, projects, virtual project paths, and model or plugin catalogs) separate from client-device state (window chrome, zoom, fullscreen, device notifications, clipboard, appearance, and local exports).
- Confine native desktop bridge imports to the shell area behind runtime capability checks so browser, mobile, and hidden test sessions degrade cleanly.
- Keep client state retargetable across hosts rather than binding module-level state permanently to one origin or socket instance.
- Bundle scripts and stylesheets as separate static entry graphs without runtime style injection so unit suites execute client modules directly in Node without bundler loaders.
