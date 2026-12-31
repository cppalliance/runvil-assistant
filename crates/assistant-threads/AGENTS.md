# assistant-threads

Owns active and archived conversations, their background turn tasks, and replayable subscriptions. Refuses to own network transports, window rendering, model discovery, or tool execution. Subscribers can answer a pending approval only after catching up to that exact event on the matching turn. Unsent follow-up drafts accept edits solely from the latest claimed writer lease, and status reads never claim it.

- Keep multi-conversation lifecycle separate from the single-conversation turn loop so neither becomes a gravity well.
