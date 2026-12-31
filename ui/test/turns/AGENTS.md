# turns

Verify end-to-end turn execution, approval cards, per-turn and process approval modes, Stop, interrupted answers, built-in error and output bounds, activity disclosures and tool-output snapshots against loopback fixtures. Leave pure state logic to `ui/unit/turns/`, user-configured token and tool limit pickers to `ui/test/models/`, and socket-drop races to `ui/test/transport/`. Confirm restart reopens past approvals as read-only history and resets interactive review.
