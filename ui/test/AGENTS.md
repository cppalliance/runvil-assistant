# Client Integration Tests

End-to-end suites exercise the compiled application, loopback server, and real webview across disposable profiles. Deterministic feature scenarios live in subdirectories mirroring source areas, while real-model diagnostics and containerized Linux sessions live in dedicated subdirectories. The test runner, desktop harness, baseline smoke gate, and cross-area concurrency suites stay at this root. Pure state and parser checks go into the unit tree so desktop runs stay focused on real window behavior.

- Serialize desktop test runs across parallel worktrees so real windows never compete for operating-system focus.
- Keep suite basenames unique across all subdirectories so targeted runner filters stay unambiguous.
- Place feature-specific keyboard shortcut scenarios in the owning feature subdirectory rather than the shell subdirectory.
- Keep automated suites compatible with hidden-window execution by supplying synthetic fixtures or IPC intercepts instead of opening blocking native dialogs.
