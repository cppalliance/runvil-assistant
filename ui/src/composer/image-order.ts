// Scope: Composer thumbnail slot reordering across ready image attachments while preserving text attachment snapshots.
// Excludes: Image context-menu UI (image-copy.ts), attachment chip rendering (attachment.ts), and removal Undo (attachment-undo.ts).
import type { Picked } from "./attachment";
import type { Chat } from "../chats/chat";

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
