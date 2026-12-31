# assistant-input

Validates user messages, quotes, project instruction snapshots, inline image metadata, and attached text snapshots before a turn starts. Refuses to own model calls, plugin runtimes, conversation history, or socket transport. Attachment names never open host paths, and inline images never enter the tool workspace. Keep this crate free of turn execution and plugin hosting so server and chat layers can share input preparation cleanly.
