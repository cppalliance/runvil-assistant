# unit/turns

Test live turn state machines, replay cursor catch-up, permission resolution, per-turn approval scope, Stop retry markers, interrupted-answer retention and activity disclosure in memory. Leave real provider fixtures and socket drops to `ui/test/turns/`. Keep area-only stubs here, move cross-area fakes to `ui/unit/` root, and verify reconnect never duplicates decisions or submissions.
