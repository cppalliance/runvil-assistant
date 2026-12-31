# test/turns

Verify end-to-end turn execution, approval cards, per-turn and process approval modes, Stop, interrupted answers, tool budgets, large outputs and failure recovery against loopback fixtures. Leave real-model runs to `ui/test/live/`. Assert durable journal recovery after restart never repeats effects or restores expired grants, and keep multi-chat concurrency gates in `ui/test/` root.
