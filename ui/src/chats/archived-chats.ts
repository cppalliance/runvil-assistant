// Scope: Archived chats modal picker dialog, title search, and confirmed restore-and-open focus handoff.
// Excludes: Archive protocol state, composer input blocking, and sidebar row parking (chat-archive.ts).
type ArchivedChat = { id: string; title: string };

// Persistence owns membership and safe retry. This view selects a chat only
// after a confirmed restore, while the same dialog opening still owns focus.
export function archivedChats(host: {
  entries: () => readonly ArchivedChat[];
  restore: (id: string) => Promise<string | null>;
  select: (id: string) => void;
  storageStatus: () => string;
  retryStorage: () => void;
  fallback: HTMLElement;
}): {
  trigger: HTMLButtonElement;
  open: () => void;
  sync: () => void;
  restoreAndOpen: (id: string, after?: () => void) => void;
} {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.textContent = "Archived chats";
  trigger.className = "archived-chats-trigger";
  const dialog = document.createElement("dialog");
  dialog.className = "archived-chats";
  const heading = document.createElement("div");
  heading.className = "archived-chats-heading";
  const title = document.createElement("h2");
  title.id = "archived-chats-title";
  title.textContent = "Archived chats";
  dialog.setAttribute("aria-labelledby", title.id);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  heading.append(title, close);
  const label = document.createElement("label");
  label.textContent = "Search archived chat titles";
  const query = document.createElement("input");
  query.type = "search";
  query.autocomplete = "off";
  label.append(query);
  const error = document.createElement("p");
  error.role = "alert";
  const status = document.createElement("p");
  status.role = "status";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry saving";
  const empty = document.createElement("p");
  empty.role = "status";
  const rows = document.createElement("ul");
  dialog.append(heading, label, error, status, retry, empty, rows);
  document.body.append(dialog);
  const buttons = new Map<string, HTMLButtonElement>();
  let previous: HTMLElement | undefined;
  let opening = 0;
  let pending = false;
  let composing = false;
  let handoffEnter = false;
  let selected: { id: string; after?: () => void } | undefined;
  const isOpen = () => dialog.open;

  function sync() {
    if (!dialog.open) return;
    const all = host.entries();
    const text = query.value.trim().toLocaleLowerCase();
    const entries = all.filter(entry => entry.title.toLocaleLowerCase().includes(text));
    empty.hidden = !!entries.length;
    empty.textContent = all.length ? "No archived chats match this search." : "No archived chats.";
    const storage = host.storageStatus();
    status.textContent = [pending ? "Restoring chat…" : "", storage].filter(Boolean).join(" ");
    status.hidden = !status.textContent;
    retry.hidden = pending || !storage;
    query.disabled = pending;
    const focused = document.activeElement;
    const oldIndex = Array.from(rows.children).findIndex(row => row.contains(focused));
    for (const [id, button] of buttons) {
      if (entries.some(entry => entry.id === id)) continue;
      button.parentElement?.remove();
      buttons.delete(id);
    }
    for (const [index, entry] of entries.entries()) {
      let button = buttons.get(entry.id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.dataset.chat = entry.id;
        const name = document.createElement("strong");
        const action = document.createElement("span");
        action.textContent = "Restore and open";
        button.append(name, action);
        button.onclick = () => {
          if (button?.isConnected && rows.contains(button)) void restore(entry.id);
        };
        const row = document.createElement("li");
        row.append(button);
        rows.append(row);
        buttons.set(entry.id, button);
      }
      if (button.firstChild) button.firstChild.textContent = entry.title;
      button.disabled = pending;
      const row = button.parentElement;
      if (row && rows.children[index] !== row) rows.insertBefore(row, rows.children[index] ?? null);
    }
    if (focused instanceof HTMLElement && rows.contains(focused)) focused.focus({ preventScroll: true });
    else if (oldIndex >= 0 && !pending) {
      const next = rows.children[Math.min(oldIndex, rows.children.length - 1)]?.querySelector("button");
      (next ?? query).focus();
    }
  }

  async function restore(id: string, after?: () => void) {
    if (!dialog.open || pending || composing || !host.entries().some(entry => entry.id === id)) return;
    const attempt = opening;
    pending = true;
    error.hidden = true;
    sync();
    let failure: string | null;
    try {
      failure = await host.restore(id);
    } catch {
      failure = "Couldn’t restore this chat. Reconnect and try again.";
    }
    pending = false;
    if (attempt !== opening || !isOpen()) {
      sync();
      return;
    }
    if (failure) {
      error.textContent = failure;
      error.hidden = false;
      sync();
      (buttons.get(id) ?? query).focus();
    } else {
      selected = { id, after };
      dialog.close();
    }
  }

  function open() {
    if (document.querySelector("dialog[open]")) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    opening++;
    selected = undefined;
    composing = false;
    error.hidden = true;
    dialog.showModal();
    sync();
    query.focus();
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    opening++;
    const target = selected;
    selected = undefined;
    if (target) {
      host.select(target.id);
      target.after?.();
    } else {
      (previous?.isConnected ? previous : host.fallback).focus({ preventScroll: true });
    }
    previous = undefined;
  };
  close.onclick = () => { dialog.close(); };
  trigger.onclick = open;
  retry.onclick = () => {
    host.retryStorage();
    sync();
  };
  query.oninput = sync;
  query.addEventListener("compositionstart", () => { composing = true; });
  query.addEventListener("compositionend", () => { composing = false; });
  dialog.oncancel = event => { if (composing) event.preventDefault(); };
  dialog.addEventListener("keydown", event => {
    const target = event.target;
    const item = target instanceof HTMLButtonElement && rows.contains(target) ? target : undefined;
    if (target !== query && !item) return;
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.isComposing && !composing) dialog.close();
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (item && !event.isComposing && !composing && !event.repeat) {
        handoffEnter = true;
        item.click();
      }
    } else if (!event.isComposing && !composing && !pending) {
      const choices = Array.from(rows.querySelectorAll("button"));
      const index = item ? choices.indexOf(item) : -1;
      const next = event.key === "ArrowDown"
        ? choices[Math.min(index + 1, choices.length - 1)]
        : event.key === "ArrowUp"
          ? (index <= 0 ? (item ? query : choices.at(-1)) : choices[index - 1])
          : undefined;
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter && !dialog.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
  return {
    trigger,
    open,
    sync,
    restoreAndOpen(id, after) {
      open();
      if (dialog.open) void restore(id, after);
    },
  };
}
