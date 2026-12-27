import type { Attachment } from "./protocol";

export type Selection = { files: Attachment[] } & (
  | { kind: "reading" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
);

const maxBytes = 64 * 1024;

export function fileTransfers(
  editor: HTMLTextAreaElement,
  overlay: HTMLElement,
  add: (files: File[]) => void,
): void {
  const accepts = (target: EventTarget | null) =>
    target instanceof Element && !!target.closest("main") && !document.querySelector("dialog[open]");

  let expiry: number | undefined;
  const clear = () => {
    clearTimeout(expiry);
    overlay.hidden = true;
  };
  const drag = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    overlay.hidden = !accepts(event.target);
    event.dataTransfer.dropEffect = overlay.hidden ? "none" : "copy";
    // An external source can cancel without sending dragend to WebView2.
    // Dragover continues to fire while a drag is still over the window.
    clearTimeout(expiry);
    expiry = window.setTimeout(clear, 900);
  };
  window.addEventListener("blur", clear);
  document.addEventListener("keydown", event => { if (event.key === "Escape") clear(); });
  document.addEventListener("dragenter", drag);
  document.addEventListener("dragover", drag);
  document.addEventListener("dragleave", event => { if (!event.relatedTarget) clear(); });
  document.addEventListener("dragend", clear);
  document.addEventListener("drop", event => {
    clear();
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    if (accepts(event.target)) add(Array.from(event.dataTransfer.files));
  });
  editor.addEventListener("paste", event => {
    const files = event.clipboardData?.files;
    if (!files?.length) return;
    event.preventDefault();
    add(Array.from(files));
  });
}

// Reject the entire new batch on error. Files already shown stay selected.
export async function read(files: Attachment[], batch: File[]): Promise<Selection> {
  const failed = (message: string): Selection => ({ files, kind: "failed", message });
  if (files.length + batch.length > 8) return failed("Choose up to 8 files.");
  const names = new Set(files.map(file => file.name.toLowerCase()));
  let size = files.reduce((sum, file) => sum + new TextEncoder().encode(file.text).length, 0);
  for (const file of batch) {
    const key = file.name.toLowerCase();
    if (names.has(key)) return failed("Choose files with different names.");
    names.add(key);
    if (file.size > maxBytes) return failed("Choose a file of 64 KB or less.");
    size += file.size;
    if (size > maxBytes) return failed("Choose files totaling 64 KB or less.");
  }
  const result = [...files];
  try {
    for (const file of batch) {
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\0")) return failed("Choose a readable UTF-8 text file.");
      result.push({ name: file.name, text });
    }
    return { kind: "ready", files: result };
  } catch {
    return failed("Choose a readable UTF-8 text file.");
  }
}

export function fileList(
  host: HTMLElement,
  template: HTMLTemplateElement,
  update: (files: Attachment[]) => void,
): (selection?: Selection) => void {
  let displayed: Selection | undefined;
  return selection => {
    if (selection === displayed) return;
    displayed = selection;
    host.replaceChildren();
    host.hidden = !selection;
    if (!selection) return;
    const files = selection.files;
    const item = (label: string, index?: number) => {
      const chip = document.createElement("span");
      chip.className = "file";
      const name = document.createElement("span");
      name.textContent = label;
      const remove = template.content.querySelector("button")?.cloneNode(true);
      if (!(remove instanceof HTMLButtonElement)) throw new Error("Missing file remove button");
      remove.setAttribute("aria-label", index === undefined ? "Dismiss" : "Remove attachment");
      remove.setAttribute("aria-description", label);
      remove.onclick = () => { update(files.filter((_, i) => index !== i)); };
      chip.append(name, remove);
      host.append(chip);
    };
    files.forEach((file, index) => { item(file.name, index); });
    if (selection.kind === "failed") item(selection.message);
    if (selection.kind === "reading") item("Reading files…");
  };
}
