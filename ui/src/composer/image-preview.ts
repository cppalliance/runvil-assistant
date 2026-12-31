import { imageZoom } from "./image-zoom";
import { imageCopy } from "./image-copy";
import type { ImageOrder } from "./image-order";

// Share a single modal between the composer and every message. Navigation
// stays within the attachments beside the selected image.
export function imagePreview(
  dialog: HTMLDialogElement, order?: (image: HTMLImageElement) => ImageOrder | undefined,
): () => void {
  const image = dialog.querySelector("img");
  const close = dialog.querySelector<HTMLButtonElement>(".close");
  const previous = dialog.querySelector<HTMLButtonElement>(".previous");
  const next = dialog.querySelector<HTMLButtonElement>(".next");
  if (!image || !close || !previous || !next) throw new Error("Missing image controls");
  const resetZoom = imageZoom(dialog, image);
  const resetCopy = imageCopy(dialog, image, order);
  let images: HTMLImageElement[] = [];
  let index = 0;
  const show = (position: number) => {
    const selected = images[position];
    if (!selected) return;
    resetCopy();
    resetZoom();
    index = position;
    image.alt = selected.alt;
    image.src = selected.src;
    if ((index === 0 && document.activeElement === previous) ||
        (index === images.length - 1 && document.activeElement === next)) close.focus();
    previous.hidden = index === 0;
    next.hidden = index === images.length - 1;
  };

  document.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const thumbnail = event.target.closest(".open-image")?.querySelector("img");
    const group = thumbnail?.closest("#selected, .question");
    if (!thumbnail || !group) return;
    images = Array.from(group.querySelectorAll<HTMLImageElement>(".open-image img"));
    show(images.indexOf(thumbnail));
    dialog.showModal();
  });
  previous.onclick = () => { show(index - 1); };
  next.onclick = () => { show(index + 1); };
  close.onclick = () => { dialog.close(); };
  dialog.onclick = event => {
    if (event.target === dialog) dialog.close();
  };
  dialog.onkeydown = event => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show(index + (event.key === "ArrowLeft" ? -1 : 1));
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    resetCopy();
    resetZoom();
    images = [];
    image.removeAttribute("src");
    image.alt = "";
  };
  return resetCopy;
}
