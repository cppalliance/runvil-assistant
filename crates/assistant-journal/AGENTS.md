# assistant-journal

Record and replay a conversation through the public Runvil journal. Leave storage internals and execution to their owners. Commit intent before dispatch and confirmed results before continuing. A lost acknowledgment can hide a successful commit: reconcile before admission, report interrupted work as uncertain and never retry effects during recovery. Replay only durable public events.
