# assistant-journal

Records and replays durable conversation transcripts over the underlying stream journal. It refuses to own storage engine internals or live turn execution. Turn admission commits before external dispatch and confirmed milestones commit before continuing. Reconciliation reports interrupted work as uncertain without repeating effects, and replay surfaces only durable public events.
