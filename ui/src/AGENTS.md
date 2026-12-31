# Client Source

Feature areas own browser state machines, views, and wire adapters for the portable client. Domain logic, dialogs, and area coordinators live in feature subdirectories. Only document markup, top-level client composition, the layered stylesheet entry, and generated wire declarations stay at this root. Shared helpers go into the lowest feature area owning their concept, and tests go into sibling test trees, keeping feature slices self-contained and shipped bundles minimal.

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
