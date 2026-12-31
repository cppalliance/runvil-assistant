# assistant-threads

Own conversation lifetimes, admission and subscriptions independently of clients. Leave single-turn execution to the conversation loop. Reattach to existing work with original pending decisions; only a caught-up subscriber can answer once. Admit one turn per chat while others progress. Restrict follow-up edits to the latest writer and keep project changes atomic with admission.
