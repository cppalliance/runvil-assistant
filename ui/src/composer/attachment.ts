// Scope: Composer attachment reading, batch size/type validation, drag-drop/paste capture, and file/paste chip rendering.
// Excludes: Removal Undo banner (attachment-undo.ts), image slot reordering (image-copy.ts), and lightbox preview (image-preview.ts).
import type { Attachment } from "../protocol";
import { openFileButton } from "../files/file-snapshot";

// Only the attachment payload crosses the loopback socket. Image names stay local.
export type Picked = { name: string; size: number; payload: Attachment; pasted?: boolean };
export type Selection = { files: Picked[] } & (
  | { kind: "reading" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
);

const inlineBytes = 64 * 1024;
const maxBytes = 1024 * 1024;
const maxImages = 4 * 1024 * 1024;

// Reuse the exact submitted payload and access mode. Image filenames never
// cross the socket, so label them by format on a fresh page.
export function restoredFile(payload: Attachment): Picked {
  if (payload.kind !== "image") {
    return { name: payload.name, size: new TextEncoder().encode(payload.text).length, payload };
  }
  const name = payload.data.startsWith("data:image/png;") ? "image.png" : "image.jpeg";
  const encoded = payload.data.slice(payload.data.indexOf(",") + 1);
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return { name, size: encoded.length * 3 / 4 - padding, payload };
}

function isImage(file: Pick<File, "type">): boolean {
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
  { canAttach, add, paste }: {
    canAttach: () => boolean;
    add: (files: File[]) => void;
    paste: (text: string) => boolean;
  },
): { sync: () => void } {
  const composer = editor.closest(".composer");
  if (!(composer instanceof HTMLElement)) throw new Error("Missing composer surface");
  const available = () => canAttach() && !editor.closest("[inert]") && !document.querySelector("dialog[open]");
  const accepts = (target: EventTarget | null) =>
    available() && target instanceof Element && !!target.closest("main") && !target.closest("[inert]");

  let expiry: number | undefined;
  const active = (value: boolean) => {
    overlay.hidden = !value;
    composer.toggleAttribute("data-composer-drag-active", value);
  };
  const clear = () => {
    clearTimeout(expiry);
    active(false);
  };
  const drag = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) {
      clear();
      return;
    }
    event.preventDefault();
    active(accepts(event.target));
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
    const data = event.clipboardData;
    if (!data) return;
    if (data.files.length) {
      event.preventDefault();
      add(Array.from(data.files));
    } else {
      const text = data.getData("text/plain");
      if (paste(text)) event.preventDefault();
    }
  });
  return { sync() { if (!available()) clear(); } };
}

function checkBatch(files: Picked[], batch: Pick<File, "name" | "type" | "size">[]): string | undefined {
  if (files.length + batch.length > 8) return "Choose up to 8 files.";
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
      if (images > maxImages) return "Choose images totaling 4 MB or less.";
      continue;
    }
    if (/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(file.name)) {
      return "Choose a file without control or text direction characters in its name.";
    }
    const key = file.name.toLowerCase();
    if (names.has(key)) return "Choose files with different names.";
    names.add(key);
    if (file.size > maxBytes) return "Choose a text file of 1 MB or less.";
    size += file.size;
    if (size > maxBytes) return "Choose text files totaling 1 MB or less.";
  }
  return undefined;
}

// Decide once when attaching. Removing a different file must never
// upgrade an on-request attachment to direct sharing.
function textFile(files: Picked[], name: string, size: number, text: string): Picked {
  let direct = size;
  for (const file of files) if (file.payload.kind === "text") direct += file.size;
  const kind = direct > inlineBytes ? "toolFile" : "text";
  return { name, size, payload: { kind, name, text } };
}

// Fall through to the editor's normal paste unless the entire text fits.
export function pastedText(files: Picked[], text: string): Picked | undefined {
  if (text.length < 5000 || text.length > maxBytes || text.includes("\0")) return undefined;
  const size = new TextEncoder().encode(text).length;
  let name = "Pasted text.txt";
  for (let i = 2; files.some(file => file.name.toLowerCase() === name.toLowerCase()); i++) {
    name = "Pasted text (" + i.toString() + ").txt";
  }
  if (checkBatch(files, [{ name, size, type: "text/plain" }])) return undefined;
  return { ...textFile(files, name, size, text), pasted: true };
}

// Reject the entire new batch on error. Files already shown stay selected.
export async function read(files: Picked[], batch: File[]): Promise<Selection> {
  const failed = (message: string): Selection => ({ files, kind: "failed", message });
  const error = checkBatch(files, batch);
  if (error) return failed(error);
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
      result.push(textFile(result, name, size, text));
    } catch {
      return failed(isImage(file) ? "Choose a readable PNG or JPEG image." : "Choose a readable UTF-8 text file.");
    }
  }
  return { kind: "ready", files: result };
}

function onRequest(): HTMLElement {
  const badge = document.createElement("small");
  badge.className = "on-request";
  badge.textContent = "On request";
  badge.title = "Only the name, size and temporary path go to the model. "
    + "Plugins can request permission to read or search its contents during this turn.";
  badge.setAttribute("aria-description", badge.title);
  return badge;
}

function pasteChip(file: Exclude<Attachment, { kind: "image" }>, restore?: () => void): HTMLElement {
  const chip = document.createElement("span");
  chip.className = "file paste";
  const normalized = file.text.trim().replace(/\s+/gu, " ") || "Pasted text";
  const preview = openFileButton(file);
  preview.textContent = normalized.length > 80 ? normalized.slice(0, 79).replace(/[\uD800-\uDBFF]$/, "") + "…" : normalized;
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(icon.namespaceURI, "path");
  path.setAttribute("d", "M3.33 6.67Q3.33 3.33 6.67 3.33M13.33 3.33Q16.67 3.33 16.67 6.67M3.33 13.33Q3.33 16.67 6.67 16.67M13.33 16.67Q16.67 16.67 16.67 13.33M7.5 8.33h3.33M7.5 11.67h5");
  icon.append(path);
  const caption = document.createElement("span");
  caption.className = "paste-caption";
  caption.append(preview);
  if (file.kind === "toolFile") caption.append(onRequest());
  if (restore) {
    const button = document.createElement("button");
    button.className = "restore-paste";
    button.type = "button";
    button.textContent = "Show in text field";
    button.onclick = restore;
    caption.append(button);
  } else {
    const subtitle = document.createElement("span");
    subtitle.textContent = "Pasted text";
    caption.append(subtitle);
  }
  chip.append(icon, caption);
  return chip;
}

export function fileChip(file: Picked | string, restore?: () => void): HTMLElement {
  const label = typeof file === "string" ? file : file.name;
  const payload = typeof file === "string" ? undefined : file.payload;
  if (typeof file !== "string" && file.pasted && payload && payload.kind !== "image") {
    return pasteChip(payload, restore);
  }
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
    if (payload) chip.append(openFileButton(payload));
    else chip.append(label);
    if (payload?.kind === "toolFile") chip.append(onRequest());
  }
  return chip;
}

export function fileList(
  host: HTMLElement,
  template: HTMLTemplateElement,
  editor: HTMLTextAreaElement,
  canEdit: () => boolean,
  update: (files: Picked[], removed?: Picked) => void,
): (selection?: Selection) => void {
  let displayed: Selection | undefined;
  // Keep preview buttons mounted when a pending deletion locks this draft.
  const edits: { button: HTMLButtonElement; named: boolean }[] = [];
  const sync = () => {
    const disabled = !canEdit();
    for (const { button, named } of edits) button.disabled = disabled || (named && displayed?.kind === "reading");
  };
  return selection => {
    if (selection === displayed) {
      sync();
      return;
    }
    displayed = selection;
    edits.length = 0;
    host.replaceChildren();
    host.hidden = !selection;
    if (!selection) return;
    const files = selection.files;
    const current = () => displayed === selection && canEdit();
    // Reading owns the whole pending batch. Only its explicit cancellation
    // control may replace that selection before the batch settles.
    const editable = () => current() && selection.kind !== "reading";
    const item = (label: string, index?: number) => {
      const file = index === undefined ? undefined : files[index];
      const discard = (removed?: Picked) => {
        if (file ? editable() : current()) update(files.filter((_, i) => index !== i), removed);
      };
      const chip = fileChip(file ?? label, () => {
        if (!editable() || !file || file.payload.kind === "image") return;
        editor.setRangeText(file.payload.text, editor.selectionStart, editor.selectionEnd, "end");
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        discard();
      });
      const remove = template.content.querySelector("button")?.cloneNode(true);
      if (!(remove instanceof HTMLButtonElement)) throw new Error("Missing file remove button");
      const action = file?.pasted ? "Remove pasted text attachment" :
        file?.payload.kind === "image" ? "Remove " + label : "Remove attachment";
      const statusAction = selection.kind === "reading" ? "Cancel reading files" : "Dismiss";
      remove.setAttribute("aria-label", index === undefined ? statusAction : action);
      if (index === undefined) remove.title = statusAction;
      remove.setAttribute("aria-description", label);
      remove.onclick = () => { discard(file); };
      const restore = chip.querySelector<HTMLButtonElement>(".restore-paste");
      if (restore) edits.push({ button: restore, named: true });
      edits.push({ button: remove, named: file !== undefined });
      chip.append(remove);
      host.append(chip);
    };
    files.forEach((file, index) => { item(file.name, index); });
    if (selection.kind === "failed") item(selection.message);
    if (selection.kind === "reading") item("Reading files…");
    sync();
  };
}
