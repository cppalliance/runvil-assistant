// Scope: Archive membership state machine, archive eligibility checks, composer archive locks, and sidebar row parking.
// Excludes: Archived chats modal picker dialog UI (archived-chats.ts) and permanent chat deletion (removal.ts).
import { archivedChats } from "./archived-chats";
import type { Chat, Workspace } from "./chat";
import type { Command, ServerEvent, TurnKey } from "../protocol";
import type { ComposerBlock } from "../composer/composer-actions";

type Result = Extract<ServerEvent, { kind: "archiveResult" }>;
type Change = {
  archived: boolean;
  uncertain: boolean;
  unconfirmed: boolean;
  timer: number;
  resolve: (error: string | null) => void;
};
type Archives = {
  trigger: HTMLButtonElement;
  archived: (id: string) => boolean;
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
}): Archives {
  let members = new Set<string>();
  let recovering = new Set<string>();
  const changes = new Map<string, Change>();
  const parked = new Map<string, { row: HTMLElement; place: Comment }>();
  const notice = document.createElement("aside");
  notice.className = "archive-notice";
  notice.hidden = true;
  notice.role = "alert";
  const message = document.createElement("p");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry archiving";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Dismiss";
  notice.append(message, retry, dismiss);
  document.body.append(notice);
  let noticeVersion = 0;
  let failed: string | undefined;
  const chat = (id: string) => workspace.chats.find(item => item.id === id);
  const archived = (id: string) => members.has(id) && !host.pending(id) && !recovering.has(id);
  const picker = archivedChats({
    entries: () => workspace.chats
      .filter(item => archived(item.id))
      .map(item => ({ id: item.id, title: item.button.textContent || "New chat" })),
    restore: id => change(id, false),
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
      if (archived(current.id)) {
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
    retry.disabled = !failed || !!reason(failed);
    retry.title = failed ? reason(failed) ?? "" : "";
    picker.sync();
  }

  function uncertain(id: string, current: Change) {
    if (changes.get(id) !== current) return;
    clearTimeout(current.timer);
    current.uncertain = true;
    current.unconfirmed = true;
    current.resolve("Archive change is unconfirmed. Reconnect to check its state, or retry the same change.");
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

  async function archive(id: string) {
    const version = ++noticeVersion;
    failed = undefined;
    notice.hidden = true;
    const result = await change(id, true);
    if (version !== noticeVersion || !result) return;
    failed = id;
    const label = chat(id)?.button.textContent || "this chat";
    message.textContent = "Couldn’t confirm archiving “" + label + "”. " + result;
    notice.hidden = false;
    sync();
  }
  retry.onclick = () => {
    if (failed) void archive(failed);
  };
  dismiss.onclick = () => {
    noticeVersion++;
    failed = undefined;
    notice.hidden = true;
  };

  return {
    trigger: picker.trigger,
    archived,
    reason,
    sync,
    caughtUp() { recovering.clear(); },
    open: picker.open,
    restoreAndOpen: picker.restoreAndOpen,
    archive(id: string) { void archive(id); },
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
      noticeVersion++;
      failed = undefined;
      notice.hidden = true;
      for (const current of changes.values()) {
        clearTimeout(current.timer);
        current.resolve("Reconnected. Check the updated chat list before trying again.");
      }
      changes.clear();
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
        if (failed === result.thread) {
          noticeVersion++;
          failed = undefined;
          notice.hidden = true;
        }
        const current = chat(result.thread);
        if (result.archived && current && workspace.active === current && !pending.uncertain) {
          host.select(undefined, current.project);
        }
      }
      pending.resolve(result.error);
      sync();
      host.refresh();
    },
    disconnected() {
      for (const [id, current] of changes) uncertain(id, current);
    },
    forget(id: string) {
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
