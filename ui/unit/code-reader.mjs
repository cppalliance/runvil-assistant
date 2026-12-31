// Record renderer handoffs; native tests use the actual snapshot registry.
export function openFileButton(file) {
  globalThis.codeSnapshots.push(file);
  const button = document.createElement("button");
  button.className = "open-file";
  return button;
}
