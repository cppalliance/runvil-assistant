# transport

Verify WebSocket disconnects, webview reloads, handshake recovery, Stop and Steer reconnect races and catalog preservation across dropped sockets against loopback fixtures. Leave pure frame-validation permutations to `ui/unit/transport/` and normal turn lifecycles to `ui/test/turns/`. Confirm each submitted turn and approved tool executes at most once and awaits explicit user action when confirmation was lost.
