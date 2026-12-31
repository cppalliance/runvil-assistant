// Capture the real history renderer's handoff; native tests exercise Files.
export function openFileButton(file) {
  globalThis.outputSnapshots.push(file);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "open-file";
  return button;
}
