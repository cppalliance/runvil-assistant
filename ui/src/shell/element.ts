// Scope: Type-checked lookup of required static shell and feature DOM elements by ID.
// Excludes: Dynamic DOM construction, event wiring, and optional element queries.
export function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`Missing ${id}`);
  return node;
}
