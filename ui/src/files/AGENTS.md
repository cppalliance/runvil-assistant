# files

Own the Files panel, tabs, immutable text/code snapshots (`file-snapshot.ts`), diff/Markdown previews, file-note selection, sidebar project folders/pins/renames (`projects.ts`, `project-controls.ts`), `@` filename lookup and one-turn `AGENTS.md` sharing. Leave host filesystem access to the host and per-chat custom instructions to `composer/`. Address project files strictly by project ID and virtual `/project/...` paths, never leaking host paths.
