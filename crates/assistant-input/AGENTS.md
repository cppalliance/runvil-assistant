# assistant-input

Validate submitted prompts, per-chat instructions (`MAX_TEXT_BYTES`) and snapshotted attachments. Leave execution, `@` project mention lookup (`assistant-plugins`) and permission decisions to other crates. Preserve selection order and treat attachment names strictly as labels, never host paths. Only explicitly shared content enters the prompt; tool-only files supply metadata and inline images stay outside the tool workspace.
