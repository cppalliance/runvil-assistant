# assistant-threads

Owns host conversation lifetimes, journal reconciliation, turn admission, archive state, follow-up queues, and client subscriptions. It refuses to own single-turn model loops, wire sockets, or profile file persistence. Each chat runs at most one active turn independently of client disconnects, while project changes commit atomically with admission. Only a caught-up subscriber may answer a pending review once, and only the latest writer updates queued follow-ups.
