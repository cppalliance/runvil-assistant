# assistant-inference

Connects to the local Runvil daemon to discover models and freeze validated inference settings for one turn. It refuses to own conversation history, tool loops, wire provider protocols, or raw provider credentials. Selectable options come from live daemon capabilities, so catalog refreshes leave active turns unchanged and unavailable selections require explicit user choice. Streaming emits only visible answer text and safe error messages.
