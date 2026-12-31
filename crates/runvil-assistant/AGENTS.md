# runvil-assistant

Own client-device Tauri window startup, native startup/shutdown error dialogs, local file-export IPC and shutdown. Leave conversations and persistence to `assistant-server`. Open only after the server is ready and restrict navigation and native privileges to its exact origin. Keep native hooks strictly for client-side windowing and file export so the client can target remote hosts later. Reject invalid profile overrides and isolate hidden-test profiles.
