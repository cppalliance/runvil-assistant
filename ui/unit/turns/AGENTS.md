# turns

Test live turn state machines, replay cursor catch-up, permission resolution, per-turn and process approval modes, Stop retry markers, interrupted-answer retention, tool-output snapshots and activity disclosure. Leave real provider fixtures and socket drops to `ui/test/turns/`. Verify `resumed` snapshots reconcile pending state and spend a recorded Stop retry at most once at the replay boundary.
