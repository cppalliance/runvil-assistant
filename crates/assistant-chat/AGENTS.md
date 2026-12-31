# assistant-chat

Drives one conversation's turns across model requests, ordered tool reviews, steering, and history updates. Refuses to own sockets, storage backends, window state, or multi-conversation registries. Tool starts, tool results, and final history updates wait for durable commit acknowledgments before advancing, and dropping one stops the turn. History containing reasoning or opaque provider replay data stays bound to its original model, endpoint, and dialect.

- Keep the single-conversation turn loop separate from multi-conversation lifecycle so neither becomes a gravity well.
