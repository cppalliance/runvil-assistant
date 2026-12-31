# assistant-inference

Discovers ready models and freezes validated inference settings for a single turn. Refuses to own conversation history, tool loops, replay binding, or automatic retries. Only verified, tool-compatible reasoning overrides are offered, and frozen settings stay fixed across catalog refreshes. Streaming forwards visible text only, and errors map strictly to fixed messages because raw provider text can echo prompts, bodies, or URLs.

- Keep this adapter thin and single-crate over the underlying runtime services instead of splitting model discovery, provider, and API layers.
