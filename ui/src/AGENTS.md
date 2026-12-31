# TypeScript module scope rules

Every handwritten TypeScript file under `ui/src/` (everything except generated `ui/src/protocol.ts`) starts with an explicit two-line boundary header at lines 1-2, verified mechanically by `ui/unit/check-scope.mjs`:

```ts
// Scope: <the single state machine, user surface, or shared primitive this file owns>.
// Excludes: <adjacent concerns left to named sibling modules or areas>.
```

Module boundaries follow scope, so cohesive files grow as large as their state machine requires. Keep related logic readable on normal lines rather than splitting a cohesive module or packing statements onto single lines.

## Bright-line rules for what belongs in one TypeScript file

Any developer or agent auditing `ui/src/` can test every file against four bright-line rules:

1. **Keep one state machine together (Private-State Rule).** All code that mutates the same private state transitions, invariants or DOM ownership belongs in one file, whether that file is 60 lines or 600 lines. Never split a state machine into helper files that mutate exposed fields on a shared record or pass callback bags back and forth to a single caller.
2. **Split on scope creep (Scope-Creep Rule).** Before editing a file, read its `// Scope:` and `// Excludes:` lines. If a change crosses that boundary, extract a new file with its own `// Scope:` and `// Excludes:` header only when it introduces:
   - a distinct user surface, dialog or menu with its own open/close/focus/keyboard lifecycle,
   - an independent state owner or protocol request/response cycle testable without constructing the parent DOM view, or
   - a domain-free primitive called by **two or more** modules.
3. **Coordinators wire; leaf modules implement (Coordinator Rule).** Composition modules connect child modules and route events. Keep feature DOM construction, parsing and modal keyboard loops inside leaf modules, and never turn a leaf module into a hidden coordinator for unrelated areas, add barrel `index.ts` files, or create `common/` or `utils/` folders.
4. **Keep single-caller helpers with their owner (No-Shard Rule).** Do not carve a small single-caller fragment out of its sole owner unless it isolates a hard architectural boundary (such as `@tauri-apps/*` in `ui/src/shell/` or a Zod schema imported across areas). When refactoring, fold single-caller shards back into their owning module so private state stays private.

## Where files belong in `ui/src/`

Put feature TypeScript modules inside the owning `ui/src/<area>/` subdirectory (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/`, `transcript/`), governed by each area's under-80-word `AGENTS.md`.

**When NOT to put a file in `ui/src/<area>/` (and where to put it instead):**
- Keep **only** `ui/src/index.html` (document shell), `ui/src/app.css` (the single stylesheet owning `@layer reset, theme, shell, chat` and custom-property tokens), `ui/src/app.ts` (top-level client composition), `ui/src/AGENTS.md`, and generated `ui/src/protocol.ts` at `ui/src/` root.
- Place multi-area TypeScript helpers in the lowest owning area from the table in `ui/AGENTS.md`.
- Put fast in-memory tests in `ui/unit/` and real-window scenarios in `ui/test/`.
