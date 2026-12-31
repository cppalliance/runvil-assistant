// Scope: Immutable text/code Snapshot WeakMap registry and .open-file trigger button creation.
// Excludes: Snapshot tab rendering and saving (file-viewer.ts, file-options.ts) and /project/... reference links (project-reference.ts).

export type Snapshot = { name: string; text: string };

// A reader action owns the exact text it was created for. Never resolve a
// snapshot's display name or a copied button's attributes as a local path.
const snapshots = new WeakMap<HTMLButtonElement, Snapshot>();

export function openFileButton(file: Snapshot): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "open-file";
  button.title = "Open file";
  button.textContent = file.name;
  button.setAttribute("aria-label", "Open file " + file.name);
  button.setAttribute("aria-controls", "file-viewer");
  button.setAttribute("aria-expanded", "false");
  snapshots.set(button, file);
  return button;
}

export function lookupSnapshot(button: HTMLButtonElement): Snapshot | undefined {
  return snapshots.get(button);
}
