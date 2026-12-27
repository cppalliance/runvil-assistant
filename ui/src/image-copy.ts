import { copyIcon, copyNotice } from "./clipboard";
import { menuNavigation } from "./menus";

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

export function imageCopy(dialog: HTMLDialogElement, preview: HTMLImageElement): () => void {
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
  menuNavigation(menu, [item]);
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
    if (event.newState === "closed") item.onclick = null;
  };
  document.addEventListener("contextmenu", event => {
    if (!(event.target instanceof Element)) return;
    const image = event.target === preview ? preview : event.target.closest(".open-image")?.querySelector("img");
    if (!image || !canCopy(navigator.clipboard)) return;
    event.preventDefault();
    reset();
    const parent = image === preview ? dialog : document.body;
    parent.append(menu, notice);
    item.onclick = () => {
      const source = image.src;
      menu.hidePopover();
      if (image.isConnected) void feedback.copy(() => writeImage(source), "", "Could not copy image");
    };
    menu.showPopover();
    const fit = (coordinate: number, maximum: number) => Math.max(8, Math.min(coordinate, maximum - 8)).toString() + "px";
    menu.style.left = fit(event.clientX, innerWidth - menu.offsetWidth);
    menu.style.top = fit(event.clientY, innerHeight - menu.offsetHeight);
  });
  return reset;
}
