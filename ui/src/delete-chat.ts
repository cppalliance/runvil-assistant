// Keep the chat visible until Rust confirms the in-memory history was
// released. A late acknowledgement must never remove a different chat.
export function deleteChatDialog(
  dialog: HTMLDialogElement,
  request: (thread: string) => string | null,
  remove: (thread: string) => void,
): {
  open: (thread: string, title: string) => void;
  complete: (thread: string, removed: boolean) => void;
  disconnected: () => void;
} {
  const name = dialog.querySelector("#delete-name");
  const error = dialog.querySelector<HTMLElement>('[role="alert"]');
  const cancel = dialog.querySelector<HTMLButtonElement>("button");
  const confirm = dialog.querySelector<HTMLButtonElement>(".danger");
  if (!name || !error || !cancel || !confirm) throw new Error("Missing delete controls");
  let selected = "";
  let timer: number | undefined;

  const busy = (wait: boolean) => {
    cancel.disabled = confirm.disabled = wait;
    confirm.textContent = wait ? "Deleting…" : "Delete";
  };
  const fail = (message: string) => {
    clearTimeout(timer);
    timer = undefined;
    busy(false);
    error.hidden = false;
    error.textContent = message;
  };
  const disconnected = () => {
    if (timer !== undefined) fail("Couldn’t confirm deletion. Reconnect and try again.");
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
    open(thread, title) {
      selected = thread;
      name.textContent = title;
      error.hidden = true;
      dialog.showModal();
    },
    complete(thread, removed) {
      if (timer === undefined || thread !== selected) return;
      if (!removed) {
        fail("Couldn’t delete the chat. Try again.");
        return;
      }
      clearTimeout(timer);
      timer = undefined;
      busy(false);
      dialog.close();
      remove(thread);
    },
    disconnected,
  };
}
