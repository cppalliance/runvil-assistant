# runvil-assistant

Provides the desktop window entry point that hosts the embedded local server. Refuses to expose a library surface or own conversations, drafts, inference, or Plugin logic. An invalid profile directory override fails startup instead of falling back to the default user profile. Hidden test windows activate only when isolated data and webview profile directories are both explicitly supplied.
