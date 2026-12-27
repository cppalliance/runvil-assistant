import type { Attachment } from "./protocol";

export type Selection = { files: Attachment[] } & (
  | { kind: "reading" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
);

const maxBytes = 64 * 1024;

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
