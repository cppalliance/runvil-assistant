import type { Attachment } from "./protocol";

// Only the provider payload crosses the socket. Screenshot names stay local.
export type Picked = { name: string; size: number; payload: Attachment };
export type Selection = { files: Picked[] } & (
  | { kind: "reading" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
);

const maxBytes = 64 * 1024;
const maxImages = 4 * 1024 * 1024;

function isImage(file: File): boolean {
  return file.type === "image/png" || file.type === "image/jpeg";
}

async function imageData(file: File): Promise<string> {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Image read failed"));
    };
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = data;
  await image.decode();
  return data;
}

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
export async function read(files: Picked[], batch: File[]): Promise<Selection> {
  const failed = (message: string): Selection => ({ files, kind: "failed", message });
  if (files.length + batch.length > 8) return failed("Choose up to 8 files.");
  const names = new Set<string>();
  let size = 0;
  let images = 0;
  for (const file of files) {
    if (file.payload.kind === "image") images += file.size;
    else {
      size += file.size;
      names.add(file.name.toLowerCase());
    }
  }
  for (const file of batch) {
    if (isImage(file)) {
      images += file.size;
      if (images > maxImages) return failed("Choose images totaling 4 MB or less.");
      continue;
    }
    const key = file.name.toLowerCase();
    if (names.has(key)) return failed("Choose files with different names.");
    names.add(key);
    if (file.size > maxBytes) return failed("Choose a file of 64 KB or less.");
    size += file.size;
    if (size > maxBytes) return failed("Choose files totaling 64 KB or less.");
  }
  const result = [...files];
  for (const file of batch) {
    const { name, size } = file;
    try {
      if (isImage(file)) {
        const data = await imageData(file);
        result.push({ name, size, payload: { kind: "image", data } });
        continue;
      }
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\0")) return failed("Choose a readable UTF-8 text file.");
      result.push({ name, size, payload: { kind: "text", name, text } });
    } catch {
      return failed(isImage(file) ? "Choose a readable PNG or JPEG image." : "Choose a readable UTF-8 text file.");
    }
  }
  return { kind: "ready", files: result };
}

export function fileChip(label: string, payload?: Attachment): HTMLElement {
  const chip = document.createElement("span");
  if (payload?.kind === "image") {
    chip.className = "thumbnail";
    const image = new Image(122, 122);
    image.alt = label;
    image.src = payload.data;
    image.draggable = false;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open-image";
    open.setAttribute("aria-haspopup", "dialog");
    open.append(image);
    chip.append(open);
  } else {
    chip.className = "file";
    const name = document.createElement("span");
    name.textContent = label;
    chip.append(name);
  }
  return chip;
}

export function fileList(
  host: HTMLElement,
  template: HTMLTemplateElement,
  update: (files: Picked[]) => void,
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
      const payload = index === undefined ? undefined : files[index]?.payload;
      const chip = fileChip(label, payload);
      const remove = template.content.querySelector("button")?.cloneNode(true);
      if (!(remove instanceof HTMLButtonElement)) throw new Error("Missing file remove button");
      const action = payload?.kind === "image" ? "Remove " + label : "Remove attachment";
      remove.setAttribute("aria-label", index === undefined ? "Dismiss" : action);
      remove.setAttribute("aria-description", label);
      remove.onclick = () => { update(files.filter((_, i) => index !== i)); };
      chip.append(remove);
      host.append(chip);
    };
    files.forEach((file, index) => { item(file.name, index); });
    if (selection.kind === "failed") item(selection.message);
    if (selection.kind === "reading") item("Reading files…");
  };
}
