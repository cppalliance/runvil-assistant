// Fit is the image's untransformed CSS size. Presets refer to its original
// pixel dimensions, so 100% shows the same details after a window resize.
export function imageZoom(dialog: HTMLDialogElement, image: HTMLImageElement): () => void {
  const trigger = dialog.querySelector<HTMLButtonElement>("#image-zoom");
  const label = trigger?.querySelector("span");
  const menu = dialog.querySelector<HTMLElement>("#zoom-menu");
  const check = menu?.querySelector("svg");
  if (!trigger || !label || !menu || !check) throw new Error("Missing zoom controls");
  const presets = Array.from(menu.querySelectorAll("button"));
  let percent: number | undefined;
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
  const render = (animate = false) => {
    if (!dialog.open || !image.naturalWidth || !image.clientWidth) return;
    const fit = 100 * Math.min(image.clientWidth / image.naturalWidth, image.clientHeight / image.naturalHeight);
    if (!fit) return;
    scale = Math.min(5, Math.max(Math.min(1, 10 / fit), (percent ?? fit) / fit));
    percent = scale === 1 ? undefined : scale * fit;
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

  for (const button of presets) {
    button.onclick = () => {
      menu.hidePopover();
      percent = button.value ? Number(button.value) : undefined;
      render(true);
      (scale > 1 ? image : trigger).focus({ preventScroll: true });
    };
  }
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
  const resize = new ResizeObserver(() => { render(); });
  resize.observe(dialog);
  resize.observe(image);
  image.onload = () => { render(); };

  return () => {
    stop();
    percent = undefined;
    scale = 1;
    pan(0, 0);
    label.textContent = "Fit";
    image.removeAttribute("tabindex");
    image.removeAttribute("aria-keyshortcuts");
    if (menu.matches(":popover-open")) menu.hidePopover();
  };
}
