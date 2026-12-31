# TypeScript module scope rules

Every handwritten TypeScript file under `ui/src/` (everything except generated `protocol.ts`) starts with an explicit two-line boundary header at lines 1-2, verified mechanically by `ui/unit/check-scope.mjs`:

```ts
// Scope: <the single state machine, user surface, or shared primitive this file owns>.
// Excludes: <adjacent concerns left to named sibling modules or areas>.
```

There is **no line-count limit**. Never split a cohesive module or pack multiple statements onto long lines to shorten a file; judge module boundaries strictly by scope.

## Bright-line rules for what belongs in one TypeScript file

Any developer or agent auditing `ui/src/` can test every file against four bright-line rules:

1. **Keep one state machine together (Private-State Rule).** All code that mutates the same private state transitions, invariants or DOM ownership belongs in one file, whether that file is 60 lines or 600 lines. Never split a state machine into helper files that mutate exposed fields on a shared record or pass callback bags back and forth to a single caller.
2. **Split on scope creep, never on line count (Scope-Creep Rule).** Before editing a file, read its `// Scope:` and `// Excludes:` lines. If a change crosses that boundary, extract a new file with its own `// Scope:` and `// Excludes:` header when - and only when - it introduces:
   - a distinct user surface, dialog or menu with its own open/close/focus/keyboard lifecycle,
   - an independent state owner or protocol request/response cycle testable without constructing the parent DOM view, or
   - a domain-free primitive called by **two or more** modules.
3. **Coordinators wire; leaf modules implement (Coordinator Rule).** Composition files (`app.ts`, `chats/chat-list.ts`, `composer/composer.ts`, `composer/composer-files.ts`, `files/file-viewer.ts`, `models/model-controls.ts`) connect child modules and route events. Keep feature DOM construction, parsing and modal keyboard loops inside leaf modules, and never turn a leaf module into a hidden coordinator for unrelated areas.
4. **Never create single-caller shards (No-Shard Rule).** Do not carve a small single-caller fragment out of its sole owner unless it isolates a hard architectural boundary (such as `@tauri-apps/*` in `shell/` or a Zod schema imported across areas). When refactoring, fold single-caller shards back into their owning module so private state stays private.

## Root files in `ui/src/`

Keep **only** `index.html` (document shell), `app.css` (the single stylesheet owning `@layer reset, theme, shell, chat` and custom-property tokens), `app.ts` (top-level client composition), and generated `protocol.ts` at `ui/src/` root. All other TypeScript files belong in their owning `<area>/` subdirectory (`transport/`, `shell/`, `turns/`, `composer/`, `chats/`, `files/`, `models/`, `transcript/`).
