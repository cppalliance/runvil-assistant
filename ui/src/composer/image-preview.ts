// Scope: Modal #image-preview lightbox dialog, sibling attachment navigation, and image pan/zoom controls.
// Excludes: Image context-menu copy/reorder menu (image-copy.ts) and thumbnail chip rendering (attachment.ts).
import { imageCopy, type ImageOrder } from "./image-copy";

const steps = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];

// Fit is the image's untransformed CSS size. Presets refer to its original
// pixel dimensions, so 100% shows the same details after a window resize.
function imageZoom(dialog: HTMLDialogElement, image: HTMLImageElement): () => void {
  const trigger = dialog.querySelector<HTMLButtonElement>("#image-zoom");
  const label = trigger?.querySelector("span");
  const menu = dialog.querySelector<HTMLElement>("#zoom-menu");
  const check = menu?.querySelector("svg");
  if (!trigger || !label || !menu || !check) throw new Error("Missing zoom controls");
  const presets = Array.from(menu.querySelectorAll("button"));
  let fit = 100;
  let scale = 1;
  let x = 0;
  let y = 0;
  let drag: { id: number; left: number; top: number } | undefined;

  const stop = () => {
    if (drag && image.hasPointerCapture(drag.id)) image.releasePointerCapture(drag.id);
    drag = undefined;
    image.classList.remove("dragging");
  };
  const pan = (left: number, top: number, animate = false) => {
    // Leave room to read the edge without losing the image offscreen.
    const bound = (offset: number, overflow: number) => {
      const limit = overflow > 0 ? overflow / 2 + 24 : 0;
      return Math.max(-limit, Math.min(offset, limit));
    };
    x = bound(left, image.clientWidth * scale - dialog.clientWidth);
    y = bound(top, image.clientHeight * scale - dialog.clientHeight);
    image.classList.toggle("animate", animate);
    image.style.transform = scale === 1 ? "" : "translate(" + x.toString() + "px, " + y.toString()
      + "px) scale(" + scale.toString() + ")";
  };
  const render = (percent?: number, animate = false, pointer?: MouseEvent) => {
    if (!dialog.open || !image.naturalWidth || !image.clientWidth) return;
    fit = 100 * Math.min(image.clientWidth / image.naturalWidth, image.clientHeight / image.naturalHeight);
    if (!fit) return;
    const previous = scale;
    scale = Math.min(5, Math.max(Math.min(1, 10 / fit), (percent ?? fit) / fit));
    // Hold the pixel under the pointer stationary until an edge is reached.
    if (pointer && previous !== scale) {
      const box = image.getBoundingClientRect();
      x += (1 - scale / previous) * (pointer.clientX - box.x - box.width / 2);
      y += (1 - scale / previous) * (pointer.clientY - box.y - box.height / 2);
    }
    const shown = Math.round(scale * fit);
    const fitted = shown === Math.round(fit);
    label.textContent = fitted ? "Fit" : shown.toString() + "%";
    const selected = presets.find(button => button.value === (fitted ? "" : shown.toString()));
    if (check.parentElement !== selected) {
      check.parentElement?.removeAttribute("aria-current");
      check.remove();
      selected?.append(check);
    }
    selected?.setAttribute("aria-current", "true");
    if (scale > 1) {
      image.tabIndex = 0;
      image.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown ArrowLeft ArrowRight");
    } else {
      stop();
      image.removeAttribute("tabindex");
      image.removeAttribute("aria-keyshortcuts");
    }
    pan(x, y, animate);
  };

  const choose = (percent?: number) => {
    if (menu.matches(":popover-open")) menu.hidePopover();
    render(percent, true);
    (scale > 1 ? image : trigger).focus({ preventScroll: true });
  };
  for (const button of presets) {
    button.onclick = () => {
      choose(button.value ? Number(button.value) : undefined);
    };
  }
  dialog.addEventListener("keydown", event => {
    if (!event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const increase = event.key === "+" || event.key === "=" || event.code === "NumpadAdd";
    const decrease = event.key === "-" || event.key === "_" || event.code === "NumpadSubtract";
    const reset = !event.shiftKey && (event.code === "Digit0" || event.code === "Numpad0");
    if (!increase && !decrease && !reset) return;
    event.preventDefault();
    if (reset) {
      choose();
      return;
    }
    const fitted = Math.round(fit);
    const current = Math.round(fit * scale);
    const levels = [...steps, fitted].sort((a, b) => increase ? a - b : b - a);
    const next = levels.find(level => increase ? level > current : level < current);
    if (next !== undefined) choose(next === fitted ? undefined : next);
  });
  dialog.addEventListener("wheel", event => {
    if (event.target instanceof Element && event.target.closest("button, [role=menu]")) return;
    if (!event.ctrlKey && scale <= 1) return;
    event.preventDefault();
    if (event.ctrlKey) {
      render(fit * scale * Math.exp(-event.deltaY / 100), false, event);
    } else {
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE;
      pan(
        x - event.deltaX * (page ? dialog.clientWidth : unit),
        y - event.deltaY * (page ? dialog.clientHeight : unit),
      );
    }
  }, { passive: false });
  menu.onkeydown = event => {
    if (event.key === "Tab") menu.hidePopover();
    if (!event.key.startsWith("Arrow")) return;
    event.stopPropagation();
    event.preventDefault();
    const index = presets.findIndex(item => item === document.activeElement);
    const delta = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    presets[(index + delta + presets.length) % presets.length]?.focus();
  };
  image.onkeydown = event => {
    if (scale <= 1 || event.isComposing) return;
    const dx = event.key === "ArrowLeft" ? 40 : event.key === "ArrowRight" ? -40 : 0;
    const dy = event.key === "ArrowUp" ? 40 : event.key === "ArrowDown" ? -40 : 0;
    if (!dx && !dy) return;
    event.stopPropagation();
    event.preventDefault();
    pan(x + dx, y + dy, true);
  };
  image.onpointerdown = event => {
    if (scale <= 1 || drag || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    image.focus({ preventScroll: true });
    image.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, left: x - event.clientX, top: y - event.clientY };
    image.classList.add("dragging");
  };
  image.onpointermove = event => {
    if (drag?.id === event.pointerId) pan(drag.left + event.clientX, drag.top + event.clientY);
  };
  image.onlostpointercapture = stop;
  const resize = new ResizeObserver(() => {
    render(scale === 1 ? undefined : fit * scale);
  });
  resize.observe(dialog);
  resize.observe(image);
  image.onload = () => { render(); };

  return () => {
    stop();
    fit = 100;
    scale = 1;
    pan(0, 0);
    label.textContent = "Fit";
    image.removeAttribute("tabindex");
    image.removeAttribute("aria-keyshortcuts");
    if (menu.matches(":popover-open")) menu.hidePopover();
  };
}

// Share a single modal between the composer and every message. Navigation
// stays within the attachments beside the selected image.
export function imagePreview(
  dialog: HTMLDialogElement,
  order?: (image: HTMLImageElement) => ImageOrder | undefined,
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
  let queuedGroup: HTMLElement | undefined;
  const sourceObserver = new MutationObserver(() => {
    if (queuedGroup && !queuedGroup.isConnected) retireQueued();
  });
  function releaseQueued() {
    sourceObserver.disconnect();
    queuedGroup = undefined;
  }
  function retireQueued() {
    releaseQueued();
    resetCopy();
    dialog.close();
  }
  const show = (position: number) => {
    if (queuedGroup && !queuedGroup.isConnected) { retireQueued(); return; }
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
    const group = thumbnail?.closest<HTMLElement>("#selected, .question, .queued-images");
    if (!thumbnail || !group) return;
    releaseQueued();
    if (group.matches(".queued-images")) {
      const queue = group.closest("#follow-ups");
      if (!queue || !group.isConnected) return;
      queuedGroup = group;
      // Queue edits and Undo rebuild rows. Never adopt a replacement group,
      // even when it contains the same filenames and image bytes.
      sourceObserver.observe(queue, { childList: true, subtree: true });
    }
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
    releaseQueued();
    resetCopy();
    resetZoom();
    images = [];
    image.removeAttribute("src");
    image.alt = "";
  };
  return resetCopy;
}
