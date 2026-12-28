# Implementation references

External reference links moved from `AGENTS.md`. For architecture guidance on implementing in-scope features in Runvil Assistant, read [architecture.md](architecture.md).

## Codex harness and agent loop

- [openai/codex](https://github.com/openai/codex) - upstream repository for the read-only local `../codex` clone (`codex-rs/core`, `codex-rs/app-server`, `codex-rs/app-server-protocol`, and `codex-rs/app-server/tests/suite/v2`).
- [Unlocking the Codex harness](https://openai.com/index/unlocking-the-codex-harness/) - reasoning behind the server and client responsibilities (local notes in [sources/unlocking-the-codex-harness.md](sources/unlocking-the-codex-harness.md)).
- [Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop/) - prompt construction, tool calls, context management, and caching (local notes in [sources/unrolling-the-codex-agent-loop.md](sources/unrolling-the-codex-agent-loop.md)).

## Product specification

- [ChatGPT Learn](https://learn.chatgpt.com/docs/features) - feature descriptions and intended workflows for in-scope desktop features (local notes under `design/sources/`).
