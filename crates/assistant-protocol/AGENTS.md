# assistant-protocol

Defines the shared wire contract between the host server and connected clients. It refuses to own runtime execution, storage, or network transport. Work and approvals bind to exact conversation and turn identities, while transient previews and progress stay out of durable replay cursors. Wire payloads carry explicit snapshots or virtual project paths rather than host filesystem paths.
