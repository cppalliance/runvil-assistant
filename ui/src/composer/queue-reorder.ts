type Row = { row: HTMLLIElement; grip: HTMLButtonElement; drop: (position: number) => void };

// Only the preview moves during a drag. If a reply arrives, the original
// queue wins and replacing the rows cancels the gesture before it can send.
export function reorderMessages(host: HTMLElement, rows: Row[], writable: () => boolean): () => void {
  const live = host.querySelector("#reorder-status");
  if (!live) throw new Error("Missing queue reorder status");
  let cancel: (() => void) | undefined;
  rows.forEach(({ row, grip, drop }, from) => {
    let pointer: { id: number; start: number; scroll: number; y: number } | undefined;
    let frame = 0;
    let picked = false;
    let to = from;

    const move = (distance: number) => {
      const height = row.offsetHeight;
      const index = Math.min(rows.length - 1, Math.max(0, from + Math.round(distance / height)));
      if (to !== index) {
        to = index;
        live.textContent = "Position " + (to + 1).toString() + " of " + rows.length.toString();
      }
      rows.forEach(({ row }, index) => {
        const shift = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
        const offset = index === from
          ? Math.max(-from * height, Math.min(distance, (rows.length - 1 - from) * height))
          : shift * height;
        row.style.translate = "0 " + offset.toString() + "px";
      });
      if (!pointer) row.scrollIntoView({ block: "nearest" });
    };

    const finish = (commit: boolean) => {
      if (!picked && !pointer) return;
      cancel = undefined;
      cancelAnimationFrame(frame);
      const id = pointer?.id;
      pointer = undefined;
      if (id !== undefined && grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
      if (!picked) return;
      picked = false;
      const accepted = commit && writable();
      grip.removeAttribute("aria-pressed");
      row.classList.remove("moving");
      for (const item of rows) item.row.style.translate = "";
      if (accepted && to !== from) drop(to);
      to = from;
      live.textContent = accepted ? "Message dropped" : "Reordering cancelled";
    };
    // A lock can arrive after pointer capture but before the drag threshold.
    const claim = () => {
      cancel?.();
      cancel = () => { finish(false); };
    };
    const begin = () => {
      picked = true;
      grip.setAttribute("aria-pressed", "true");
      row.classList.add("moving");
      live.textContent = "Message picked up";
    };

    const drag = () => {
      if (!pointer || !picked) return;
      cancelAnimationFrame(frame);
      const bounds = host.getBoundingClientRect();
      const before = host.scrollTop;
      if (pointer.y < bounds.top + 14) host.scrollTop -= 5;
      else if (pointer.y > bounds.bottom - 14) host.scrollTop += 5;
      move(pointer.y - pointer.start + host.scrollTop - pointer.scroll);
      if (host.scrollTop !== before) frame = requestAnimationFrame(drag);
    };
    grip.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || picked || !writable()) return;
      claim();
      grip.focus({ preventScroll: true });
      grip.setPointerCapture(event.pointerId);
      pointer = { id: event.pointerId, start: event.clientY, y: event.clientY, scroll: host.scrollTop };
    };
    grip.onpointermove = event => {
      if (event.pointerId !== pointer?.id) return;
      if (!writable()) { finish(false); return; }
      pointer.y = event.clientY;
      if (!picked && Math.abs(pointer.y - pointer.start) >= 6) begin();
      drag();
    };
    grip.onpointerup = event => {
      if (event.pointerId === pointer?.id) finish(true);
    };
    grip.onlostpointercapture = event => {
      if (event.pointerId === pointer?.id) finish(false);
    };
    grip.onblur = () => { finish(false); };
    grip.onclick = event => {
      if (event.detail !== 0 || pointer) return;
      if (picked) finish(true);
      else if (writable()) { claim(); begin(); }
    };
    grip.onkeydown = event => {
      if (!writable()) { finish(false); return; }
      if (event.key === "Escape" && (picked || pointer)) {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      } else if (picked && !pointer && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        event.stopPropagation();
        move((to - from + (event.key === "ArrowUp" ? -1 : 1)) * row.offsetHeight);
      } else if (event.key === "Enter" && event.repeat) {
        event.preventDefault();
      }
    };
  });
  return () => {
    live.textContent = "";
    cancel?.();
  };
}
