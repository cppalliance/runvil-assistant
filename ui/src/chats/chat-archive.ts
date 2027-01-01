// Scope: Archive membership state machine, archive eligibility checks, composer archive locks, and sidebar row parking.
// Excludes: Archived chats modal picker dialog UI (archived-chats.ts) and permanent chat deletion (removal.ts).
import { archivedChats } from "./archived-chats";
import type { Chat, Workspace } from "./chat";
import type { Command, ServerEvent, TurnKey } from "../protocol";
import type { ComposerBlock } from "../composer/composer-actions";
import type { ToastHandle, ToastOptions, Toasts } from "../shell/toasts";

type Result = Extract<ServerEvent, { kind: "archiveResult" }>;
type Change = {
  archived: boolean;
  uncertain: boolean;
  unconfirmed: boolean;
  timer: number;
  resolve: (error: string | null) => void;
};
type ArchiveOperation = {
  target: Chat;
  notice?: ToastHandle;
  phase: "archiving" | "archived" | "undoing" | "restored" | "archive-error" | "undo-error";
  undoRequested: boolean;
  viewed: boolean;
  version: number;
  error?: string;
};
type Archives = {
  trigger: HTMLButtonElement;
  archived: (id: string) => boolean;
  listed: (id: string) => boolean;
  reason: (id: string, restore?: boolean) => string | null;
  sync: () => void;
  caughtUp: () => void;
  open: () => void;
  restoreAndOpen: (id: string, after?: () => void) => void;
  archive: (id: string) => void;
  block: (id: string) => ComposerBlock | undefined;
  ready: (ids: string[], active: TurnKey[]) => void;
  receive: (result: Result) => void;
  disconnected: () => void;
  forget: (id: string) => void;
};

export function archiveBlocker(chat: Chat, busy: boolean): string | null {
  if (busy) return "Finish or stop this chat’s running request before archiving it.";
  if (!chat.hasTurns) return "Send a message before archiving this chat.";
  if (chat.selection?.kind === "reading") return "Wait for attachments to finish loading before archiving.";
  if (chat.text.length) return "Send or clear this chat’s draft before archiving it.";
  if (chat.selection && (chat.selection.files.length || chat.selection.kind !== "ready")) {
    return "Remove this chat’s attachments before archiving it.";
  }
  if (chat.quotes.length) return "Remove this chat’s quoted passages before archiving it.";
  if (chat.mcp) return "Clear this chat’s pending MCP server selection before archiving it.";
  if (chat.instructions) return "Remove this chat’s pending project instructions before archiving it.";
  if (chat.queue.references.length) return "Review or dismiss this chat’s saved queued messages before archiving it.";
  if (chat.queue.messages.length || chat.queue.editing || chat.queue.steering) {
    return "Finish or remove this chat’s queued messages before archiving it.";
  }
  return null;
}

// Server acceptance owns membership. Sidebar rows are merely parked so project
// pagination and pinned ordering never count an archived chat as a hidden row.
export function chatArchive(workspace: Workspace, host: {
  transmit: (command: Command) => boolean;
  pending: (id: string) => boolean;
  writable: () => boolean;
  refresh: () => void;
  select: (chat?: Chat, project?: string | null) => void;
  container: (chat: Chat) => HTMLElement;
  rowsChanged: (chat: Chat) => void;
  storageStatus: () => string;
  retryStorage: () => void;
  fallback: HTMLElement;
  toasts: Toasts;
}): Archives {
  let members = new Set<string>();
  let recovering = new Set<string>();
  const changes = new Map<string, Change>();
  const parked = new Map<string, { row: HTMLElement; place: Comment }>();
  const operations = new Map<string, ArchiveOperation>();
  const chat = (id: string) => workspace.chats.find(item => item.id === id);
  const archived = (id: string) => members.has(id) && !host.pending(id) && !recovering.has(id);
  const listed = (id: string) => !archived(id) && !changes.get(id)?.archived;
  const picker = archivedChats({
    entries: () => workspace.chats
      .filter(item => archived(item.id))
      .map(item => ({ id: item.id, title: item.button.textContent || "New chat" })),
    restore: id => {
      retire(id);
      return change(id, false);
    },
    select(id) {
      const target = chat(id);
      if (target && !archived(id)) host.select(target);
    },
    storageStatus: host.storageStatus,
    retryStorage: host.retryStorage,
    fallback: host.fallback,
  });

  function reason(id: string, restore = false): string | null {
    const current = chat(id);
    if (!current) return "This chat is no longer available.";
    if (!workspace.online) return "Reconnect before changing archived chats.";
    if (!host.writable()) return "Chat settings are unavailable in this window.";
    const pending = changes.get(id);
    if (pending && !pending.uncertain) return pending.archived ? "Archiving this chat…" : "Restoring this chat…";
    if (pending && pending.archived === restore) return "Reconnect to confirm the previous archive change first.";
    return restore ? null : archiveBlocker(current, host.pending(id) || recovering.has(id));
  }

  function sync() {
    for (const current of workspace.chats) {
      const saved = parked.get(current.id);
      if (!listed(current.id)) {
        if (saved) {
          if (saved.row.isConnected) {
            saved.place.remove();
            saved.place = document.createComment("Archived chat");
            saved.row.replaceWith(saved.place);
            host.rowsChanged(current);
          }
          continue;
        }
        const row = current.button.closest("li");
        if (!row) continue;
        const place = document.createComment("Archived chat");
        row.replaceWith(place);
        parked.set(current.id, { row, place });
        host.rowsChanged(current);
      } else if (saved) {
        const container = host.container(current);
        if (saved.place.parentElement === container) {
          saved.place.replaceWith(saved.row);
        } else {
          saved.place.remove();
          container.prepend(saved.row);
        }
        saved.row.hidden = false;
        parked.delete(current.id);
        host.rowsChanged(current);
      }
    }
    picker.sync();
  }

  function uncertain(id: string, current: Change) {
    if (changes.get(id) !== current) return;
    clearTimeout(current.timer);
    current.uncertain = true;
    current.unconfirmed = true;
    const message = "Archive change is unconfirmed. Reconnect to check its state, or retry the same change.";
    operationFailed(id, current.archived, message);
    current.resolve(message);
    host.refresh();
  }

  function change(id: string, value: boolean): Promise<string | null> {
    const blocked = reason(id, !value);
    if (blocked) return Promise.resolve(blocked);
    const old = changes.get(id);
    if (old) clearTimeout(old.timer);
    return new Promise(resolve => {
      const current: Change = {
        archived: value,
        uncertain: false,
        unconfirmed: old?.unconfirmed ?? false,
        timer: 0,
        resolve,
      };
      changes.set(id, current);
      current.timer = window.setTimeout(() => { uncertain(id, current); }, 5000);
      host.refresh();
      if (!host.transmit({ kind: "setArchive", thread: id, archived: value })) {
        clearTimeout(current.timer);
        if (current.unconfirmed) current.uncertain = true;
        else changes.delete(id);
        resolve("Reconnect and try again.");
        host.refresh();
      }
    });
  }

  function currentOperation(operation: ArchiveOperation) {
    return operations.get(operation.target.id) === operation && chat(operation.target.id) === operation.target;
  }

  function retire(id: string) {
    operations.get(id)?.notice?.dismiss();
    operations.delete(id);
  }

  function publish(operation: ArchiveOperation, failure = false) {
    if (!currentOperation(operation)) return;
    const version = operation.version;
    const currentAction = () => currentOperation(operation) && operation.version === version;
    const title = "“" + operation.target.button.textContent + "”";
    const view = { label: "View", run() {
      if (!currentAction()) return;
      operation.viewed = true;
      host.select(operation.target);
    } };
    const undo = { label: "Undo", run() {
      if (!currentAction() || operation.undoRequested) return;
      operation.undoRequested = true;
      if (operation.phase === "archived") run(operation, false);
      else if (operation.phase === "archiving") publish(operation);
    } };
    let options: ToastOptions;
    switch (operation.phase) {
      case "archiving":
        options = { message: operation.undoRequested
          ? "Undo requested for " + title + ". Waiting for archive confirmation…"
          : "Archiving " + title + "…", duration: 0, actions: operation.undoRequested ? [view] : [undo, view] };
        break;
      case "archived":
        options = { message: "Archived " + title + ".", actions: [undo, view] };
        break;
      case "undoing":
        options = { message: "Restoring " + title + "…", duration: 0, actions: [view] };
        break;
      case "restored":
        options = { message: "Restored " + title + ".", tone: "success", actions: [view] };
        break;
      case "archive-error":
      case "undo-error": {
        const value = operation.phase === "archive-error";
        options = { message: "Couldn’t confirm " + (value ? "archiving " : "restoring ") + title + ". " + (operation.error ?? "Try again."),
          tone: "error", duration: 0, actions: [{ label: value ? "Retry archiving" : "Retry undo", run() {
            if (currentAction()) run(operation, value);
          } }, view] };
        break;
      }
    }
    // Dismissal retires a handle. A later failure is a new event worth showing;
    // ordinary status updates never reopen a notice the user has dismissed.
    if (failure) {
      operation.notice?.dismiss();
      operation.notice = undefined;
    }
    if (operation.notice) operation.notice.update(options);
    else operation.notice = host.toasts.show(options);
  }

  function operationFailed(id: string, archived: boolean, error: string) {
    const operation = operations.get(id);
    if (!operation) return;
    operation.version++;
    operation.phase = archived ? "archive-error" : "undo-error";
    if (archived && !changes.has(id)) operation.undoRequested = false;
    operation.error = error;
    publish(operation, true);
  }

  function run(operation: ArchiveOperation, archived: boolean) {
    if (!currentOperation(operation)) return;
    const version = ++operation.version;
    operation.phase = archived ? "archiving" : "undoing";
    operation.error = undefined;
    publish(operation);
    void change(operation.target.id, archived).then(error => {
      if (error && currentOperation(operation) && operation.version === version) {
        operationFailed(operation.target.id, archived, error);
      }
    });
  }

  function archive(id: string) {
    const target = chat(id);
    if (!target) return;
    const pending = changes.get(id);
    if (pending && !pending.uncertain) return;
    const existing = operations.get(id);
    if (pending?.archived && existing) {
      run(existing, true);
      return;
    }
    if (pending) return;
    retire(id);
    const operation: ArchiveOperation = { target, phase: "archiving", undoRequested: false, viewed: false, version: 0 };
    operations.set(id, operation);
    run(operation, true);
  }

  return {
    trigger: picker.trigger,
    archived,
    listed,
    reason,
    sync,
    caughtUp() { recovering.clear(); },
    open: picker.open,
    restoreAndOpen: picker.restoreAndOpen,
    archive,
    block(id: string): { kind: "archive"; reason: string } | undefined {
      const pending = changes.get(id);
      if (pending) {
        const reason = pending.uncertain
          ? "Archive change is unconfirmed. Reconnect or retry it before editing this chat."
          : pending.archived ? "Archiving this chat…" : "Restoring this chat…";
        return { kind: "archive", reason };
      }
      if (archived(id)) {
        return { kind: "archive", reason: "Restore this archived chat before editing or sending a message." };
      }
    },
    ready(ids: string[], active: TurnKey[]) {
      members = new Set(ids);
      recovering = new Set(active.map(key => key.thread));
      const reconciling = new Set(changes.keys());
      for (const id of reconciling) {
        const operation = operations.get(id);
        if (operation) operation.version++;
      }
      for (const current of changes.values()) {
        clearTimeout(current.timer);
        current.resolve("Reconnected. Check the updated chat list before trying again.");
      }
      changes.clear();
      for (const operation of operations.values()) {
        const id = operation.target.id;
        if (!reconciling.has(id)) {
          const expected = operation.phase === "archived" || operation.phase === "undo-error";
          if (members.has(id) !== expected) retire(id);
          continue;
        }
        if (operation.undoRequested) {
          operation.phase = members.has(id) ? "undo-error" : "restored";
          operation.error = "Reconnected. This chat is still archived. Choose Retry undo to restore it.";
        } else {
          operation.phase = members.has(id) ? "archived" : "archive-error";
          operation.error = "Reconnected. This chat is not archived. Choose Retry archiving to try again.";
        }
        publish(operation, operation.phase === "undo-error" || operation.phase === "archive-error");
      }
      sync();
    },
    receive(result: Result) {
      const pending = changes.get(result.thread);
      if (!pending || pending.archived !== result.archived) return;
      clearTimeout(pending.timer);
      if (result.error && pending.unconfirmed) pending.uncertain = true;
      else changes.delete(result.thread);
      if (!result.error) {
        if (result.archived) members.add(result.thread);
        else members.delete(result.thread);
        const operation = operations.get(result.thread);
        if (operation) {
          operation.version++;
          operation.phase = result.archived ? "archived" : "restored";
          operation.error = undefined;
        }
        const current = chat(result.thread);
        if (result.archived && current && workspace.active === current && !pending.uncertain
          && !operation?.undoRequested && !operation?.viewed) {
          host.select(undefined, current.project);
        }
        if (operation) {
          if (result.archived && operation.undoRequested && !pending.uncertain) run(operation, false);
          else {
            if (result.archived) operation.undoRequested = false;
            publish(operation);
          }
        }
      } else {
        operationFailed(result.thread, result.archived, result.error);
      }
      pending.resolve(result.error);
      sync();
      host.refresh();
    },
    disconnected() {
      for (const [id, current] of changes) uncertain(id, current);
    },
    forget(id: string) {
      retire(id);
      members.delete(id);
      recovering.delete(id);
      const pending = changes.get(id);
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve("This chat was deleted.");
        changes.delete(id);
      }
      parked.get(id)?.place.remove();
      parked.delete(id);
    },
  };
}
