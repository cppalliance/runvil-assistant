# Client Unit Tests

Area test suites verify client state machines, wire decoders, parsers, and retry clocks in memory under Node without building Rust. Feature tests and single-area stubs live in subdirectories mirroring shipped source areas. Shared source loaders, header checks, runner-helper tests, and cross-area fakes stay at this root. Layout, stylesheet, webview, and live server scenarios go into the integration tree so unit suites finish in milliseconds.

- Restore global overrides after each test so suites remain isolated within one process.
- Bundle coupled modules in a single pass when they share module-private state registries.
- Run individual suite files directly through the Node test runner when iterating on one area, since the package script expands the full unit glob.
