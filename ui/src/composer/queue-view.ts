// Scope: #follow-ups queue list DOM, hover/focus message previews, row action menus, and pointer/keyboard row reordering.
// Excludes: FollowUps queue state machine (follow-ups.ts), saved-reference review cards (queued-references.ts), and in-composer edit cancel (queued-edit.ts).
import type { FollowUps, QueuedMessage } from "./follow-ups";
import { menuNavigation } from "../shell/menus";
import { hasMessage } from "../chats/chat";
import { queuedReferences, type ReferenceActions } from "./queued-references";
import { queueClear } from "./queue-clear";
import { queueDelete } from "./queue-delete";
import { fileChip } from "./attachment";

type Row = { row: HTMLLIElement; grip: HTMLButtonElement; drop: (position: number) => void };

// Only the preview moves during a drag. If a reply arrives, the original
// queue wins and replacing the rows cancels the gesture before it can send.
function reorderMessages(host: HTMLElement, rows: Row[], writable: () => boolean): () => void {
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
      rows.forEach(({ row: itemRow }, position) => {
        const shift = position > from && position <= to ? -1 : position < from && position >= to ? 1 : 0;
        const offset = position === from
          ? Math.max(-from * height, Math.min(distance, (rows.length - 1 - from) * height))
          : shift * height;
        itemRow.style.translate = "0 " + offset.toString() + "px";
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
      if (!writable()) {
        finish(false);
        return;
      }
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
      else if (writable()) {
        claim();
        begin();
      }
    };
    grip.onkeydown = event => {
      if (!writable()) {
        finish(false);
        return;
      }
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

function summary(message: string) {
  return message.length > 80 ? message.slice(0, 79) + "…" : message;
}

function previewMessage(label: HTMLElement, message: string, position: number) {
  const preview = document.createElement("div");
  preview.popover = "auto";
  preview.role = "dialog";
  preview.tabIndex = 0;
  preview.className = "queue-preview";
  preview.setAttribute("aria-label", "Queued message preview");
  preview.ontoggle = () => {
    if (!preview.matches(":popover-open")) preview.replaceChildren();
  };
  label.after(preview);
  label.role = "group";
  label.tabIndex = 0;
  label.setAttribute("aria-label", "Preview queued message " + position.toString() + ": " + summary(message));
  let timer: number | undefined;
  let hovering = false;
  const show = (hover: boolean) => {
    clearTimeout(timer);
    if (!label.isConnected || (!message.includes("\n") && label.scrollWidth <= label.clientWidth)) return;
    hovering = hover;
    if (!preview.matches(":popover-open")) {
      preview.textContent = message;
      preview.showPopover();
      preview.scrollTop = 0;
    }
    if (!hover) preview.focus({ preventScroll: true });
  };
  const leave = () => {
    clearTimeout(timer);
    if (hovering) timer = window.setTimeout(() => {
      if (preview.matches(":popover-open") && !preview.matches(":focus-within")) preview.hidePopover();
    }, 150);
  };
  label.onpointerenter = event => {
    clearTimeout(timer);
    if (event.pointerType !== "touch" && !preview.matches(":popover-open")) {
      timer = window.setTimeout(() => { show(true); }, 700);
    }
  };
  label.onpointerleave = leave;
  preview.onpointerenter = () => { clearTimeout(timer); };
  preview.onpointerleave = leave;
  label.onclick = () => { show(false); };
  label.onkeydown = event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    show(false);
  };
}

function messageActions(
  row: HTMLLIElement, index: number, count: number, writable: () => boolean,
  canEdit: () => boolean, edit: () => void, move: (to: number) => void,
) {
  const trigger = row.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]');
  const menu = row.querySelector<HTMLElement>('[role="menu"]');
  const change = menu?.querySelector<HTMLButtonElement>('[value="edit"]');
  const up = menu?.querySelector<HTMLButtonElement>('[value="up"]');
  const down = menu?.querySelector<HTMLButtonElement>('[value="down"]');
  if (!trigger || !menu || !change || !up || !down) throw new Error("Missing queued message actions");
  trigger.popoverTargetElement = menu;
  up.hidden = index === 0;
  down.hidden = index === count - 1;
  const syncEdit = (locked = !writable()) => {
    trigger.disabled = up.disabled = down.disabled = locked;
    change.disabled = locked || !canEdit();
    change.autofocus = !change.disabled;
    (up.hidden ? down : up).autofocus = !locked && change.disabled;
    if (locked && menu.matches(":popover-open")) menu.hidePopover();
  };
  menu.onbeforetoggle = event => { if (event.newState === "open") syncEdit(); };
  menuNavigation(menu, [change, up, down]);
  change.onclick = () => { if (row.isConnected && writable() && canEdit()) edit(); };
  up.onclick = () => { move(index - 1); };
  down.onclick = () => { move(index + 1); };
  return syncEdit;
}

export function queueView(
  host: HTMLElement, template: HTMLTemplateElement, editor: HTMLTextAreaElement,
  actions: {
    resume: () => void;
    refresh: () => void;
    writable: () => boolean;
    canEdit: () => boolean;
    edit: (message: QueuedMessage) => void;
    steer: (message: QueuedMessage) => void;
    steerReason: (message: QueuedMessage) => string;
    references: ReferenceActions;
  },
): (queue: FollowUps | undefined, idle: boolean, canSteer: boolean) => void {
  const { resume, refresh, writable, canEdit, edit, steer } = actions;
  const list = host.querySelector("ol");
  const status = host.querySelector("p");
  const button = host.querySelector("button");
  if (!list || !status || !button) throw new Error("Missing queue controls");
  const references = document.createElement("div");
  host.append(references);
  const showReferences = queuedReferences(references, actions.references);
  const pause = document.createElement("button");
  pause.type = "button";
  pause.textContent = "Pause queue";
  pause.title = "Let the current response finish and keep waiting messages paused";
  button.before(pause);
  const showClear = queueClear(button, editor, { writable, refresh });
  const deletion = queueDelete(editor, { writable, refresh });
  let currentQueue: FollowUps | undefined;
  pause.onclick = () => {
    if (!currentQueue || pause.hidden || pause.disabled || !pause.isConnected || host.hidden || !writable()) return;
    currentQueue.pause(false);
    refresh();
  };
  button.onclick = () => { if (writable()) resume(); };
  let displayed: readonly QueuedMessage[] | undefined;
  let controls: ((canSteer: boolean, locked: boolean) => void)[] = [];
  let stopReordering: (() => void) | undefined;
  return (queue, idle, canSteer) => {
    currentQueue = queue;
    showClear(queue);
    deletion.sync(queue);
    host.hidden = !queue?.messages.length && !queue?.references.length;
    showReferences(queue?.references ?? []);
    status.hidden = !queue?.paused;
    button.hidden = status.hidden;
    const locked = !writable();
    pause.hidden = !queue?.messages.length || !!queue.paused;
    pause.disabled = locked || !!queue?.editing || !!queue?.steering;
    button.disabled = locked || !idle || !!queue?.steering;
    const label = queue?.paused ?? "";
    if (status.textContent !== label) status.textContent = label;
    // Turn and connection changes affect buttons without replacing rows.
    if (displayed === queue?.messages) {
      if (locked) stopReordering?.();
      for (const sync of controls) sync(canSteer, locked);
      return;
    }
    stopReordering?.();
    stopReordering = undefined;
    displayed = queue?.messages;
    controls = [];
    list.replaceChildren();
    if (!queue) return;
    const messages = queue.messages;
    const current = () => messages === displayed && messages === queue.messages && writable();
    const move = (message: QueuedMessage, to: number, focus: string) => {
      if (!current() || !messages[to] || messages[to] === message) return;
      queue.move(message, to);
      refresh();
      if (displayed === queue.messages && writable()) list.children[to]?.querySelector<HTMLButtonElement>(focus)?.focus();
    };
    const rows = messages.map((message, index) => {
      const row = template.content.firstElementChild?.cloneNode(true);
      if (!(row instanceof HTMLLIElement)) throw new Error("Missing queued message");
      const text = row.querySelector("span");
      const send = row.querySelector<HTMLButtonElement>(".steer");
      const sending = row.querySelector<HTMLElement>('[role="status"]');
      const remove = row.querySelector<HTMLButtonElement>(".remove");
      const grip = row.querySelector<HTMLButtonElement>(".grip");
      if (!text || !send || !sending || !remove || !grip) throw new Error("Missing queue row controls");
      text.className = "queued-label";
      const images = message.files.filter(file => file.payload.kind === "image");
      if (images.length) {
        const strip = document.createElement("div");
        strip.className = "queued-images";
        strip.role = "group";
        strip.setAttribute("aria-label", "Images in queued message " + (index + 1).toString());
        strip.append(...images.map(file => fileChip(file)));
        text.before(strip);
      }
      const context = message.files.map(file => file.name);
      if (message.quotes.length) context.push(message.quotes.length.toString() + " selected");
      const words = hasMessage(message.prompt) ? [message.prompt] : [];
      const label = [...context, ...words].join(" · ");
      const preview = words[0] ?? label;
      text.textContent = label;
      previewMessage(text, preview, index + 1);
      grip.hidden = queue.messages.length < 2;
      grip.setAttribute("aria-label", "Reorder queued message " + (index + 1).toString() + ": " + summary(preview));
      const editable = () => queue.steering !== message && canEdit();
      const syncEdit = messageActions(row, index, messages.length, current, editable, () => { edit(message); }, to => {
        if (row.isConnected) move(message, to, '[aria-haspopup="menu"]');
      });
      const sync = (enabled: boolean, readOnly: boolean) => {
        const pending = queue.steering === message;
        const reason = enabled ? actions.steerReason(message) : "";
        row.ariaBusy = pending ? "true" : null;
        sending.hidden = !pending && !reason;
        sending.textContent = pending ? "Applying…" : reason;
        send.hidden = !enabled || context.length > 0 || pending;
        grip.disabled = readOnly;
        send.disabled = readOnly || !!queue.steering || !!reason;
        send.title = reason || "Steer";
        remove.disabled = readOnly || pending;
        syncEdit(readOnly);
      };
      controls.push(sync);
      sync(canSteer, locked);
      send.onclick = () => {
        if (!row.isConnected || !current() || send.hidden || send.disabled || queue.steering) return;
        steer(message);
        editor.focus({ preventScroll: true });
      };
      remove.setAttribute("aria-label", "Delete queued message " + (index + 1).toString());
      remove.onclick = () => {
        if (!row.isConnected || !current() || queue.steering === message) return;
        deletion.remove(queue, message);
      };
      list.append(row);
      return { row, grip, drop: (to: number) => { move(message, to, ".grip"); } };
    });
    if (rows.length > 1) stopReordering = reorderMessages(host, rows, current);
  };
}
