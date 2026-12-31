# assistant-mcp

Connects one explicitly selected MCP server per turn through its installed Plugin. Refuses to own server configuration storage, chat history, approval policy, or workspace file access. Startup leaves server resources empty, and listing reads local settings only. Calls fail closed if local server settings changed after discovery or while another call is in flight.

- Keep this adapter thin and single-crate over the underlying runtime plugin instead of absorbing client transport, auth, or config layers.
