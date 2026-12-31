# runvil-assistant

Own client-device Tauri startup, local export/error dialogs (`ui/src/shell/`) and shutdown. Leave conversations and persistence to `assistant-server`. Open only after the server is ready and restrict navigation and native privileges to its exact origin. Keep native hooks strictly for client-side windowing and export (`with_project_picker` is legacy local scaffolding) so the client can target remote hosts. Reject invalid profile overrides and isolate hidden-test profiles.
