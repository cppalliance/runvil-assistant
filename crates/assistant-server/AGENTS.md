# assistant-server

Serves the built web interface over loopback HTTP and WebSocket while coordinating sessions, drafts, and background requests. Refuses to own desktop windows, native dialogs, model execution, or conversation journals. Recovery results always precede replay events so the client rebuilds its chats before any terminal event fires. Draft storage holds one writer lease across save failures and leaves corrupt or locked files untouched.
