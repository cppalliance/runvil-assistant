// Scope: Image context menu (.image-actions) for copying lossless PNG bytes to the clipboard and reordering composer image attachment slots.
// Excludes: Modal #image-preview lightbox navigation/zoom (image-preview.ts), attachment chip rendering (attachment.ts), and text clipboard helpers (shell/clipboard.ts).
import type { Chat } from "../chats/chat";
import { copyIcon, copyNotice } from "../shell/clipboard";
import { menuNavigation, showContextMenu } from "../shell/menus";
import type { Picked } from "./attachment";

export type ImageOrder = { earlier?: () => void; later?: () => void };

// Capture the draft and exact image when its menu opens. Only image slots
// move; text sharing modes, stored bytes and the text editor stay untouched.
export function imageOrder(
  root: HTMLElement,
  current: () => Chat | undefined,
  writable: () => boolean,
  change: (files: Picked[]) => void,
): (image: HTMLImageElement) => ImageOrder | undefined {
  return image => {
    const chat = current();
    const selection = chat?.selection;
    if (!chat || selection?.kind !== "ready" || !writable() || !root.contains(image)) return;
    const images = selection.files.filter(file => file.payload.kind === "image");
    const position = Array.from(root.querySelectorAll<HTMLImageElement>(".open-image img")).indexOf(image);
    const file = images[position];
    if (!file || images.length < 2 || file.payload.kind !== "image" || file.payload.data !== image.src) return;
    const move = (delta: number) => {
      const neighbor = images[position + delta];
      if (!neighbor || current() !== chat || chat.selection !== selection || !writable()
        || !root.contains(image) || !image.checkVisibility()) return;
      const files = [...selection.files];
      const from = files.indexOf(file), to = files.indexOf(neighbor);
      files[from] = neighbor;
      files[to] = file;
      change(files);
      root.querySelectorAll<HTMLButtonElement>(".open-image")[position + delta]?.focus({ preventScroll: true });
    };
    return {
      earlier: position > 0 ? () => { move(-1); } : undefined,
      later: position < images.length - 1 ? () => { move(1); } : undefined,
    };
  };
}

// Only use the attachment's original local data. Neither the dimensions of
// its thumbnail nor any panning or zooming affect the clipboard.
async function asPng(source: string): Promise<Blob> {
  const prefix = /^data:(image\/(?:png|jpeg));base64,/u.exec(source);
  if (!prefix?.[1]) throw new Error("Missing image data");
  const bytes = Uint8Array.from(atob(source.slice(prefix[0].length)), char => char.charCodeAt(0));
  const original = new Blob([bytes], { type: prefix[1] });
  if (original.type === "image/png") return original;
  const bitmap = await createImageBitmap(original);
  const canvas = document.createElement("canvas");
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not convert image");
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode image"));
    }, "image/png");
  });
}

function canCopy(clipboard: Clipboard | undefined): boolean {
  return typeof ClipboardItem !== "undefined" && typeof clipboard?.write === "function";
}

function writeImage(source: string): Promise<void> {
  // Start the write during user activation, even if JPEG conversion takes
  // longer. A synchronous clipboard denial can leave the conversion unclaimed.
  const png = asPng(source);
  void png.catch(() => undefined);
  return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

export function imageCopy(
  dialog: HTMLDialogElement, preview: HTMLImageElement,
  order?: (image: HTMLImageElement) => ImageOrder | undefined,
): () => void {
  const menu = document.createElement("div");
  menu.className = "chat-menu image-actions";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Image actions");
  menu.popover = "auto";
  const item = document.createElement("button");
  item.type = "button";
  item.setAttribute("role", "menuitem");
  item.autofocus = true;
  item.append(copyIcon().svg, "Copy image");
  menu.append(item);
  const moves = (["earlier", "later"] as const).map(direction => {
    const button = document.createElement("button");
    button.type = "button";
    button.role = "menuitem";
    button.textContent = "Move image " + direction;
    menu.append(button);
    return { direction, button };
  });
  menuNavigation(menu, [item, ...moves.map(move => move.button)]);
  menu.addEventListener("keydown", event => {
    if (event.key.startsWith("Arrow")) event.stopPropagation();
  });

  const notice = document.createElement("div");
  notice.id = "image-copy-notice";
  notice.setAttribute("role", "status");
  const feedback = copyNotice(notice);
  function reset() {
    if (menu.matches(":popover-open")) menu.hidePopover();
    feedback.clear();
  }
  menu.onbeforetoggle = event => {
    if (event.newState === "closed") {
      item.onclick = null;
      for (const { button } of moves) button.onclick = null;
    }
  };
  document.addEventListener("contextmenu", event => {
    if (!(event.target instanceof Element)) return;
    const image = event.target === preview ? preview : event.target.closest(".open-image")?.querySelector("img");
    if (!image) return;
    const ordering = order?.(image);
    const copying = canCopy(navigator.clipboard);
    if (!copying && !ordering) return;
    event.preventDefault();
    reset();
    const parent = image === preview ? dialog : document.body;
    parent.append(menu, notice);
    item.disabled = !copying;
    for (const { direction, button } of moves) {
      const move = ordering?.[direction];
      button.hidden = !ordering;
      button.disabled = !move;
      button.onclick = () => {
        if (!menu.matches(":popover-open") || button.disabled) return;
        menu.hidePopover();
        move?.();
      };
    }
    item.onclick = () => {
      if (!menu.matches(":popover-open") || item.disabled) return;
      const source = image.src;
      menu.hidePopover();
      if (image.isConnected) void feedback.copy(() => writeImage(source), "", "Could not copy image");
    };
    image.closest<HTMLButtonElement>(".open-image")?.focus({ preventScroll: true });
    showContextMenu(menu, event);
    if (!copying) moves.find(move => !move.button.disabled)?.button.focus();
  });
  return reset;
}
