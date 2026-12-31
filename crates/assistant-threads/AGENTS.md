# assistant-threads

Own conversation lifetimes, `assistant-journal` reconciliation, admission, archive/follow-up state, terminal heads and subscriptions independently of clients. Leave single-turn loops to `assistant-chat` and profile file writers to `assistant-server`. Reattach to existing work with original pending decisions; only a caught-up subscriber can answer once. Admit one turn per chat while others progress, restrict follow-up edits to the latest writer, and keep project changes atomic with admission.
