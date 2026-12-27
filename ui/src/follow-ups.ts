import type { Picked } from "./attachment";
import { menuNavigation } from "./menus";
import type { QueuedText } from "./protocol";
import { reorderMessages } from "./queue-reorder";

// Capture the contents of the composer at the time the user queued it.
// The next draft can change independently, including its attachments.
export type Outgoing = { prompt: string; files: Picked[]; quotes: string[] };
export type QueuedMessage = Outgoing & { id: string };

type Draft = Outgoing & { start: number; end: number; direction: "forward" | "backward" | "none" };
type Edit = {
  original: QueuedMessage;
  consumed?: boolean;
  previous: QueuedMessage | undefined;
  next: QueuedMessage | undefined;
  draft: Draft;
};

function plainText(message: Outgoing) {
  return !message.files.length && !message.quotes.length;
}

export class FollowUps {
  messages: readonly QueuedMessage[] = [];
  paused = "";
  editing: Edit | undefined;
  steering: QueuedMessage | undefined;

  restore(rows: QueuedText[], steering: string | null): void {
    this.messages = rows.map(({ id, text }) => ({ id, prompt: text, files: [], quotes: [] }));
    this.steering = this.messages.find(message => message.id === steering);
    this.pause(false);
  }

  // An unfinished edit keeps its last committed row. Never restore a
  // message without the files or quotes the user intended to include.
  textRows(): QueuedText[] {
    const rows = this.editing ? this.withEdit(this.editing) : this.messages;
    return rows.filter(plainText)
      .map(({ id, prompt }) => ({ id, text: prompt }));
  }

  add(message: Outgoing): boolean {
    if (this.messages.length >= 8 || this.paused || this.editing) return false;
    this.messages = [...this.messages, { ...message, id: crypto.randomUUID() }];
    return true;
  }

  remove(message: QueuedMessage): void {
    if (message === this.steering) return;
    this.messages = this.messages.filter(item => item !== message);
    if (!this.messages.length && !this.editing) this.paused = "";
  }

  // Admission may race the reconnect snapshot. A late or replayed
  // confirmation still consumes the exact original, even during an edit.
  consume(request: string, text: string): void {
    const matches = (row: QueuedMessage) => row.id === request && row.prompt === text && plainText(row);
    if (this.editing && matches(this.editing.original)) {
      this.editing.consumed = true;
      return;
    }
    const row = this.messages.find(matches);
    if (!row) return;
    if (this.steering === row) this.steering = undefined;
    this.remove(row);
  }

  beginEdit(original: QueuedMessage, draft: Draft): boolean {
    const index = this.messages.indexOf(original);
    if (index < 0 || this.editing || original === this.steering) return false;
    this.editing = { original, previous: this.messages[index - 1], next: this.messages[index + 1], draft };
    this.remove(original);
    return true;
  }

  // Earlier messages may already have been sent. Restore relative to
  // the surviving neighbors, never to a stale array index.
  private withEdit({ previous, next, original, consumed }: Edit, replacement?: Outgoing): QueuedMessage[] {
    const messages = [...this.messages];
    // Steering request IDs cannot be reused for a changed instruction.
    const unchanged = !replacement || (plainText(original) && plainText(replacement) && replacement.prompt === original.prompt);
    if (consumed && unchanged) return messages;
    const after = previous ? messages.indexOf(previous) : -1;
    const before = next ? messages.indexOf(next) : -1;
    const row = unchanged ? original : { ...replacement, id: crypto.randomUUID() };
    messages.splice(after >= 0 ? after + 1 : Math.max(0, before), 0, row);
    return messages;
  }

  finishEdit(running: boolean, replacement?: Outgoing): Draft {
    if (!this.editing) throw new Error("Missing queued message edit");
    const { draft } = this.editing;
    this.messages = this.withEdit(this.editing, replacement);
    this.editing = undefined;
    if (!this.messages.length) this.paused = "";
    else if (!running && !this.paused) this.pause(false);
    return draft;
  }

  move(message: QueuedMessage, destination: number): void {
    const index = this.messages.indexOf(message);
    if (index < 0 || index === destination || destination < 0 || destination >= this.messages.length) return;
    const reordered = [...this.messages];
    reordered.splice(index, 1);
    reordered.splice(destination, 0, message);
    this.messages = reordered;
  }

  pause(interrupted: boolean): void {
    if (this.messages.length || this.editing) this.paused = interrupted ? "Queue paused because you interrupted" : "Queue paused";
  }

  // Only a complete, uninterrupted answer or a deliberate Resume can
  // advance this chat. A failed socket write must leave the message here.
  advance(start: (message: Outgoing) => boolean, resume = false): void {
    const message = this.messages[0];
    if (!message || this.steering || (this.paused && !resume)) return;
    if (!start(message)) {
      this.pause(false);
      return;
    }
    this.paused = "";
    this.remove(message);
  }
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
  row: HTMLLIElement, index: number, count: number, canEdit: () => boolean, edit: () => void, move: (to: number) => void,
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
  const syncEdit = () => {
    change.disabled = !canEdit();
    change.autofocus = !change.disabled;
    (up.hidden ? down : up).autofocus = change.disabled;
  };
  menu.onbeforetoggle = syncEdit;
  menuNavigation(menu, [change, up, down]);
  change.onclick = edit;
  up.onclick = () => { move(index - 1); };
  down.onclick = () => { move(index + 1); };
  return syncEdit;
}

export function queueView(
  host: HTMLElement, template: HTMLTemplateElement, editor: HTMLTextAreaElement,
  actions: {
    resume: () => void;
    refresh: () => void;
    canEdit: () => boolean;
    edit: (message: QueuedMessage) => void;
    steer: (message: QueuedMessage) => void;
  },
): (queue: FollowUps | undefined, idle: boolean, canSteer: boolean) => void {
  const { resume, refresh, canEdit, edit, steer } = actions;
  const list = host.querySelector("ol");
  const status = host.querySelector("p");
  const button = host.querySelector("button");
  if (!list || !status || !button) throw new Error("Missing queue controls");
  button.onclick = resume;
  let displayed: readonly QueuedMessage[] | undefined;
  let controls: ((canSteer: boolean) => void)[] = [];
  let stopReordering: (() => void) | undefined;
  return (queue, idle, canSteer) => {
    host.hidden = !queue?.messages.length;
    status.hidden = !queue?.paused;
    button.hidden = status.hidden;
    button.disabled = !idle || !!queue?.steering;
    const label = queue?.paused ?? "";
    if (status.textContent !== label) status.textContent = label;
    // Turn and connection changes affect buttons without replacing rows.
    if (displayed === queue?.messages) {
      for (const sync of controls) sync(canSteer);
      return;
    }
    stopReordering?.();
    stopReordering = undefined;
    displayed = queue?.messages;
    controls = [];
    list.replaceChildren();
    if (!queue) return;
    const move = (message: QueuedMessage, to: number, focus: string) => {
      queue.move(message, to);
      refresh();
      list.children[to]?.querySelector<HTMLButtonElement>(focus)?.focus();
    };
    const rows = queue.messages.map((message, index) => {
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
      text.textContent = [...context, message.prompt].join(" · ");
      previewMessage(text, message.prompt, index + 1);
      grip.hidden = queue.messages.length < 2;
      grip.setAttribute("aria-label", "Reorder queued message " + (index + 1).toString() + ": " + summary(message.prompt));
      const editable = () => queue.steering !== message && canEdit();
      const syncEdit = messageActions(row, index, queue.messages.length, editable, () => { edit(message); }, to => {
        if (row.isConnected) move(message, to, "[aria-haspopup]");
      });
      const sync = (enabled: boolean) => {
        const pending = queue.steering === message;
        row.ariaBusy = pending ? "true" : null;
        sending.hidden = !pending;
        send.hidden = !enabled || context.length > 0 || pending;
        send.disabled = !!queue.steering;
        remove.disabled = pending;
        syncEdit();
      };
      controls.push(sync);
      sync(canSteer);
      send.onclick = () => {
        if (!row.isConnected || send.hidden || queue.steering) return;
        steer(message);
        editor.focus({ preventScroll: true });
      };
      remove.setAttribute("aria-label", "Delete queued message " + (index + 1).toString());
      remove.onclick = () => {
        queue.remove(message);
        refresh();
        editor.setCustomValidity("");
        editor.focus();
      };
      list.append(row);
      return { row, grip, drop: (to: number) => { move(message, to, ".grip"); } };
    });
    if (rows.length > 1) stopReordering = reorderMessages(host, rows);
  };
}
