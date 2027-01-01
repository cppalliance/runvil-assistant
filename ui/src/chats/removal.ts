// Scope: Confirmation dialog state machine for exact-ID chat deletion and project removal across timeouts and reconnects.
// Excludes: Workspace removal and focus after confirmed deletion (chat-list.ts), and project reconciliation (files/project-controls.ts).
// Keep the selected item visible until Rust acknowledges its exact ID.
export function removalDialog(
  dialog: HTMLDialogElement,
  request: (id: string) => string | null,
  remove: (id: string, foreground: boolean) => void,
): {
  open: (id: string, title: string) => void;
  complete: (id: string, removed: boolean) => void;
  disconnected: () => void;
  reconnect: () => void;
  pending: (id: string) => boolean;
} {
  const name = dialog.querySelector("[data-name]");
  const error = dialog.querySelector<HTMLElement>('[role="alert"]');
  const cancel = dialog.querySelector<HTMLButtonElement>("button");
  const confirm = dialog.querySelector<HTMLButtonElement>(".danger");
  if (!name || !error || !cancel || !confirm) throw new Error("Missing delete controls");
  const project = dialog.id === "remove-project";
  const action = confirm.textContent;
  const uncertain = "Deletion is unconfirmed. Reconnect or try deleting this chat again.";
  let selected = "";
  let timer: number | undefined;
  let opener: HTMLElement | undefined;
  let list: Element | null | undefined;
  let nav: Element | null | undefined;
  let confirmed = false;
  let composing = false;
  let activationHeld: string | undefined;
  let handoffKey: string | undefined;
  // Ready already reconciles projects. For chats, keep the confirmed ID
  // independent of the visible dialog until Rust confirms it is absent.
  let deletion: { id: string; retry: boolean } | undefined;

  const busy = (wait: boolean) => {
    cancel.disabled = confirm.disabled = wait;
    confirm.textContent = wait ? (project ? "Removing…" : "Deleting…") : action;
  };
  const fail = (message: string) => {
    clearTimeout(timer);
    timer = undefined;
    busy(false);
    cancel.textContent = deletion?.id === selected ? "Close" : "Cancel";
    error.hidden = false;
    error.textContent = message;
  };
  const disconnected = () => {
    if (timer === undefined) return;
    if (deletion) deletion.retry = true;
    fail(project ? "Couldn’t confirm removal. Reconnect and try again." : uncertain);
  };
  cancel.onclick = () => { dialog.close(); };
  dialog.oncancel = event => { if (timer !== undefined || composing) event.preventDefault(); };
  dialog.addEventListener("compositionstart", () => { composing = true; });
  dialog.addEventListener("compositionend", () => { composing = false; });
  document.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") activationHeld = event.key;
  }, true);
  document.addEventListener("keyup", event => {
    if (event.key === activationHeld) activationHeld = undefined;
    if (event.key === handoffKey) handoffKey = undefined;
  }, true);
  dialog.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ")
      && (event.repeat || event.isComposing || composing || event.key === handoffKey)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    if (!confirmed) {
      const candidates = [opener, ...list?.querySelectorAll("button, [tabindex]") ?? [],
        ...nav?.querySelectorAll("button, [tabindex]") ?? [], document.getElementById("prompt")];
      const target = candidates.find((node): node is HTMLElement => node instanceof HTMLElement
        && node.isConnected && node.checkVisibility() && !node.closest("[inert]") && !node.matches(":disabled"));
      target?.focus({ preventScroll: true });
    }
    opener = undefined;
    list = nav = undefined;
    handoffKey = undefined;
  });
  const send = (id: string) => {
    if (deletion && deletion.id !== id) {
      fail("Finish deleting the other chat first.");
      return;
    }
    const foreground = dialog.open && selected === id;
    const message = request(id);
    if (message) {
      if (foreground) fail(message);
      return;
    }
    if (!project) deletion ??= { id, retry: false };
    if (!foreground) return;
    busy(true);
    error.hidden = true;
    timer = window.setTimeout(disconnected, 5000);
  };
  confirm.onclick = event => {
    if (composing || (event.detail === 0 && handoffKey)) return;
    send(selected);
  };
  return {
    open(id, title) {
      const focused = document.activeElement;
      opener = focused instanceof HTMLElement && focused !== document.body ? focused : undefined;
      list = opener?.closest("ul, [role='list']");
      nav = opener?.closest("nav");
      confirmed = false;
      composing = false;
      handoffKey = activationHeld;
      selected = id;
      name.textContent = title;
      cancel.textContent = "Cancel";
      error.hidden = true;
      if (deletion?.id === id) fail(uncertain);
      if (!project) {
        cancel.autofocus = false;
        confirm.autofocus = true;
      }
      dialog.showModal();
    },
    complete(id, removed) {
      const foreground = dialog.open && selected === id;
      if (project ? timer === undefined || !foreground : deletion?.id !== id) return;
      // A busy response to a retry says nothing about the first attempt.
      if (removed || !deletion?.retry) deletion = undefined;
      if (!removed) {
        if (foreground) fail(project ? "Couldn’t remove the project. Try again." : "Couldn’t delete the chat. Try again.");
        return;
      }
      if (foreground) {
        clearTimeout(timer);
        timer = undefined;
        busy(false);
        confirmed = true;
        dialog.close();
      }
      remove(id, foreground);
    },
    disconnected,
    reconnect() { if (deletion?.retry) send(deletion.id); },
    pending: id => deletion?.id === id,
  };
}
