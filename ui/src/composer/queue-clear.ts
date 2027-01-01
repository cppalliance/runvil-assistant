// Scope: Paused queue clearing confirmation, captured review lifetime, and dialog focus/keyboard handling.
// Excludes: Waiting-message state and eligibility (follow-ups.ts), persistence, and turn execution.
import type { FollowUps } from "./follow-ups";

export function queueClear(
  resume: HTMLButtonElement,
  editor: HTMLTextAreaElement,
  actions: { writable: () => boolean; refresh: () => void },
): (queue: FollowUps | undefined) => void {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.textContent = "Clear queue";
  trigger.hidden = true;
  resume.after(trigger);
  const dialog = document.createElement("dialog");
  const form = document.createElement("form");
  const title = document.createElement("h2");
  const description = document.createElement("p");
  const buttons = document.createElement("div");
  const cancel = document.createElement("button");
  const confirm = document.createElement("button");
  title.id = "queue-clear-title";
  description.id = "queue-clear-description";
  description.textContent = "These queued messages, including their attached files and selections, will be removed. Your current draft stays unchanged.";
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.setAttribute("aria-describedby", description.id);
  buttons.className = "dialog-actions";
  cancel.type = "button";
  cancel.textContent = "Cancel";
  cancel.autofocus = true;
  confirm.type = "submit";
  confirm.textContent = "Clear queue";
  buttons.append(cancel, confirm);
  form.append(title, description, buttons);
  dialog.append(form);
  document.body.append(dialog);

  let current: FollowUps | undefined;
  let opened: {
    queue: FollowUps;
    review: NonNullable<ReturnType<FollowUps["reviewClear"]>>;
    value: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | undefined;
  let handoffEnter = false;
  const usable = (node: HTMLElement) => node.isConnected && node.checkVisibility()
    && !node.closest("[inert], :disabled");
  function close(restore: boolean) {
    const session = opened;
    opened = undefined;
    if (dialog.open) dialog.close();
    if (!restore || !session || current !== session.queue) return;
    if (usable(trigger)) trigger.focus({ preventScroll: true });
    else if (usable(editor)) editor.focus({ preventScroll: true });
    if (editor.value === session.value && usable(editor)) {
      editor.setSelectionRange(session.start, session.end, session.direction);
    }
  }
  trigger.onclick = () => {
    if (!current || trigger.hidden || trigger.disabled || !usable(trigger) || !actions.writable() || opened) return;
    const review = current.reviewClear();
    if (!review) return;
    const session = { queue: current, review, value: editor.value,
      start: editor.selectionStart, end: editor.selectionEnd, direction: editor.selectionDirection };
    opened = session;
    title.textContent = "Clear " + review.count.toString() + " queued " + (review.count === 1 ? "message?" : "messages?");
    form.onsubmit = event => {
      event.preventDefault();
      if (opened !== session || !dialog.open) return;
      if (current !== session.queue || !actions.writable() || !review.available()) {
        close(false);
        return;
      }
      if (!review.clear()) return;
      // Retire the review before refresh can re-enter the dialog's sync.
      opened = undefined;
      dialog.close();
      actions.refresh();
      if (current === session.queue && usable(editor)) {
        editor.focus({ preventScroll: true });
        if (editor.value === session.value) editor.setSelectionRange(session.start, session.end, session.direction);
      }
    };
    dialog.showModal();
    cancel.focus();
  };
  cancel.onclick = () => { close(true); };
  dialog.oncancel = event => { event.preventDefault(); close(true); };
  dialog.onclose = () => { if (!dialog.open) close(false); };
  dialog.onkeydown = event => {
    if (event.key === "Enter") {
      if (event.repeat || event.isComposing) event.preventDefault();
      else handoffEnter = true;
    } else if (event.key === "Escape" && !event.isComposing
      && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter && !dialog.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
  return queue => {
    current = queue;
    trigger.hidden = !queue?.reviewClear();
    trigger.disabled = !actions.writable();
    if (opened && (opened.queue !== queue || !actions.writable() || !opened.review.available())) close(false);
  };
}
