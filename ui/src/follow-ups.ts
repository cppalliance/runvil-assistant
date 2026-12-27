import type { Picked } from "./attachment";

// Capture the contents of the composer at the time the user queued it.
// The next draft can change independently, including its attachments.
export type Outgoing = { prompt: string; files: Picked[]; quotes: string[] };

export class FollowUps {
  messages: readonly Outgoing[] = [];
  paused = "";

  add(message: Outgoing): boolean {
    if (this.messages.length >= 8 || this.paused) return false;
    this.messages = [...this.messages, message];
    return true;
  }

  remove(message: Outgoing): void {
    this.messages = this.messages.filter(item => item !== message);
    if (!this.messages.length) this.paused = "";
  }

  pause(interrupted: boolean): void {
    if (this.messages.length) this.paused = interrupted ? "Queue paused because you interrupted" : "Queue paused";
  }

  // Only a complete, uninterrupted answer or a deliberate Resume can
  // advance this chat. A failed socket write must leave the message here.
  advance(start: (message: Outgoing) => boolean, resume = false): void {
    const message = this.messages[0];
    if (!message || (this.paused && !resume)) return;
    if (!start(message)) {
      this.pause(false);
      return;
    }
    this.paused = "";
    this.remove(message);
  }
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
  const summary = message.length > 80 ? message.slice(0, 79) + "…" : message;
  label.setAttribute("aria-label", "Preview queued message " + position.toString() + ": " + summary);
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

export function queueView(
  host: HTMLElement, template: HTMLTemplateElement, editor: HTMLTextAreaElement, resume: () => void, refresh: () => void,
): (queue: FollowUps | undefined, idle: boolean) => void {
  const list = host.querySelector("ol");
  const status = host.querySelector("p");
  const button = host.querySelector("button");
  if (!list || !status || !button) throw new Error("Missing queue controls");
  button.onclick = resume;
  let displayed: readonly Outgoing[] | undefined;
  return (queue, idle) => {
    host.hidden = !queue?.messages.length;
    status.hidden = !queue?.paused;
    button.hidden = status.hidden;
    button.disabled = !idle;
    const label = queue?.paused ?? "";
    if (status.textContent !== label) status.textContent = label;
    if (displayed === queue?.messages) return;
    displayed = queue?.messages;
    list.replaceChildren();
    if (!queue) return;
    queue.messages.forEach((message, index) => {
      const row = template.content.firstElementChild?.cloneNode(true);
      if (!(row instanceof HTMLLIElement)) throw new Error("Missing queued message");
      const text = row.querySelector("span");
      const remove = row.querySelector("button");
      if (!text || !remove) throw new Error("Missing queue row controls");
      const context = message.files.map(file => file.name);
      if (message.quotes.length) context.push(message.quotes.length.toString() + " selected");
      text.textContent = [...context, message.prompt].join(" · ");
      previewMessage(text, message.prompt, index + 1);
      remove.setAttribute("aria-label", "Delete queued message " + (index + 1).toString());
      remove.onclick = () => {
        queue.remove(message);
        refresh();
        editor.setCustomValidity("");
        editor.focus();
      };
      list.append(row);
    });
  };
}
