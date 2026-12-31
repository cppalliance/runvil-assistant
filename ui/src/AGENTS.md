# Client Source

Feature areas own browser state machines, views, feature stylesheets, and wire adapters for the portable client. Domain logic, dialogs, styles, and area coordinators live in feature subdirectories. Only document markup, top-level client composition, the root stylesheet hub, and generated wire declarations stay at this root. Shared helpers go into the lowest feature area owning their concept, and tests go into sibling test trees, keeping slices self-contained.

## Scope headers

Every handwritten TypeScript file starts on lines one and two with an explicit boundary header checked in CI:

```ts
// Scope: <the single state machine, user surface, or shared primitive this file owns>.
// Excludes: <adjacent concerns left to sibling modules or areas>.
```

Read both lines before editing. Size files by responsibility rather than line count, and never widen a header to excuse unrelated code or pack statements onto single lines.

## Module boundary tests

1. **Keep one state machine together.** All code that mutates the same private state transitions, invariants, or DOM subtree belongs in one file. Expose operations and snapshots rather than mutable fields or callback bags.
2. **Split on a second responsibility.** Extract a new file with its own header when adding a distinct surface or dialog with its own focus and keyboard cycle, an independent request lifecycle testable without parent DOM, or a primitive shared by multiple callers.
3. **Keep wiring separate from policy.** Coordinators construct children and route events while leaf modules parse, render, and handle modal keyboard loops. Avoid re-export barrels and catch-all utility folders.
4. **Keep single-caller helpers private.** Fold single-caller fragments into their sole owner unless isolating the native desktop capability boundary or a wire schema shared across areas.

## Stylesheet boundaries

- Place feature stylesheets inside their owning area directory and wrap every rule in explicit cascade layers (`@layer`).
- Keep the root stylesheet as the sole stylesheet entry declaring layer precedence, shared resets, theme custom properties, and ordered imports for every feature stylesheet; feature stylesheets never import other stylesheets, and TypeScript never imports stylesheets.
