# assistant-journal

Persists and replays one conversation's turns through the underlying journal API. Refuses to own live tasks, model execution, tool dispatch, or the underlying storage schema. Failed or canceled admissions and writes may still have committed, so recovery always settles interrupted turns as failed without retrying work. Public replay pages include durable public events only, excluding private checkpoints, transient instructions, previews, and progress updates.

- Keep this adapter thin and single-crate over the underlying journal service instead of splitting storage, index, and history layers.
