import type { FollowUps, QueuedMessage } from "./follow-ups";
import { menuNavigation } from "../shell/menus";
import { reorderMessages } from "./queue-reorder";
import { hasMessage } from "../chats/chat";
import { queuedReferences, type ReferenceActions } from "./queued-references";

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
  const trigger = row.querySelector<HTMLButtonElement>("[aria-haspopup]");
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
        if (row.isConnected) move(message, to, "[aria-haspopup]");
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
        queue.remove(message);
        refresh();
        if (displayed !== queue.messages || !writable()) return;
        editor.setCustomValidity("");
        editor.focus();
      };
      list.append(row);
      return { row, grip, drop: (to: number) => { move(message, to, ".grip"); } };
    });
    if (rows.length > 1) stopReordering = reorderMessages(host, rows, current);
  };
}
