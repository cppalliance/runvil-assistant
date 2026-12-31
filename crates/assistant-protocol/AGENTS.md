# assistant-protocol

Defines the bidirectional wire contract shared by the local server and the web interface. Refuses to own runtime behavior, authorization rules, storage formats, or transport logic. Provisional preview and progress updates stay outside replay counts, so reconnect cursors track durable records only. Turn and request identifiers are unique only within one conversation, so multi-chat routing always pairs them with the conversation identity.

- Keep this crate a single pure leaf wire contract; do not split it into internal and server protocol crates, and keep domain crates independent of transport-specific types.
