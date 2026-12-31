# turns

Tests live turn state machines, replay cursor catch-up, approval resolution, approval modes, stop retry markers, interrupted answers, tool-output snapshots, and activity disclosures in memory. It refuses to depend on live provider fixtures or real socket drops. Replay snapshots reconcile pending state deterministically and spend recorded stop retries at most once at the catch-up boundary.
