// Keep the selected item visible until Rust acknowledges its exact ID.
export function removalDialog(
  dialog: HTMLDialogElement,
  request: (id: string) => string | null,
  remove: (id: string) => void,
): {
  open: (id: string, title: string) => void;
  complete: (id: string, removed: boolean) => void;
  disconnected: () => void;
} {
  const name = dialog.querySelector("[data-name]");
  const error = dialog.querySelector<HTMLElement>('[role="alert"]');
  const cancel = dialog.querySelector<HTMLButtonElement>("button");
  const confirm = dialog.querySelector<HTMLButtonElement>(".danger");
  if (!name || !error || !cancel || !confirm) throw new Error("Missing delete controls");
  const project = dialog.id === "remove-project";
  const action = confirm.textContent;
  let selected = "";
  let timer: number | undefined;

  const busy = (wait: boolean) => {
    cancel.disabled = confirm.disabled = wait;
    confirm.textContent = wait ? (project ? "Removing…" : "Deleting…") : action;
  };
  const fail = (message: string) => {
    clearTimeout(timer);
    timer = undefined;
    busy(false);
    error.hidden = false;
    error.textContent = message;
  };
  const disconnected = () => {
    if (timer !== undefined) fail(project ? "Couldn’t confirm removal. Reconnect and try again." : "Couldn’t confirm deletion. Reconnect and try again.");
  };
  cancel.onclick = () => { dialog.close(); };
  dialog.oncancel = event => { if (timer !== undefined) event.preventDefault(); };
  confirm.onclick = () => {
    const message = request(selected);
    if (message) {
      fail(message);
      return;
    }
    busy(true);
    error.hidden = true;
    timer = window.setTimeout(disconnected, 5000);
  };
  return {
    open(id, title) {
      selected = id;
      name.textContent = title;
      error.hidden = true;
      dialog.showModal();
    },
    complete(id, removed) {
      if (timer === undefined || id !== selected) return;
      if (!removed) {
        fail(project ? "Couldn’t remove the project. Try again." : "Couldn’t delete the chat. Try again.");
        return;
      }
      clearTimeout(timer);
      timer = undefined;
      busy(false);
      dialog.close();
      remove(id);
    },
    disconnected,
  };
}
