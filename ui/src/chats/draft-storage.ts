// Scope: Unsent draft and workspace preference persistence, byte-budget checks, Ready restoration, and storage warning status.
// Excludes: Per-chat settings (chat-settings.ts), idle drafts (composer/idle-drafts.ts), and queued drafts (composer/queued-drafts.ts).
import { hasMessage, type Chat, type Workspace } from "./chat";
import { element } from "../shell/element";
import { rememberChat, selectedChat, selectedProject } from "../turns/turn-recovery";
import type { Appearance, ChatSettings, Command, Drafts, IdleDraft, SavedQueue } from "../protocol";
import type { chatList } from "./chat-list";
import type { QueuedDrafts } from "../composer/queued-drafts";

// Persist only unsent text and preferences. An attachment, approval, MCP
// selection or rendered transcript must never become a draft on disk.
export function draftSnapshot(
  { active, chats }: Workspace,
  appearance: Appearance,
  chatSettings: ChatSettings[],
  idleDrafts: IdleDraft[],
  queuedDrafts: SavedQueue[],
): Drafts {
  const open = chats.filter(chat => !chat.hasTurns && (hasMessage(chat.text) || !!chat.chatInstructions));
  const selected = active ? open.indexOf(active) : -1;
  return {
    appearance,
    chatSettings,
    idleDrafts,
    queuedDrafts,
    items: open.map(({
      id,
      text,
      model,
      title,
      effort,
      maxTokens,
      maxToolCalls,
      chatInstructions,
      project,
      pinned,
      plugins,
    }) => ({
      id,
      text,
      model,
      title,
      effort,
      maxTokens,
      maxToolCalls,
      chatInstructions: chatInstructions ?? null,
      project,
      pinned,
      plugins,
    })),
    selected: selected === -1 ? null : selected,
  };
}

export function draftStorage(
  workspace: Workspace,
  list: Pick<ReturnType<typeof chatList>, "appearance" | "chatSettings" | "restore" | "hasProject">,
  transmit: (command: Command) => boolean,
  select: (chat?: Chat, project?: string | null) => void,
  idle: { snapshot: () => IdleDraft[]; warning: () => string },
  queued: Pick<QueuedDrafts, "snapshot">,
): {
  readonly restored: boolean;
  readonly writable: boolean;
  remember: () => void;
  restore: (drafts: Drafts | null, unsaved: boolean) => void;
  recovered: (chat: Chat) => void;
  report: (unsaved: boolean) => void;
  status: () => string;
} {
  const warning = element("draft-warning", HTMLElement);
  let restored = false;
  let selection = selectedChat();
  let writable = false;
  let oversized = false;
  let unsaved = false;
  let capacity = "";

  function draftWarning() {
    let message = "";
    if (!writable) message = "Drafts unavailable. This window will keep changes in memory.";
    else if (capacity) message = capacity;
    else if (oversized) message = "Drafts are too large to save. Shorten or clear a draft.";
    else if (unsaved) {
      message = "Couldn’t save drafts or chat settings. Archive changes may not survive closing. "
        + "Your next edit will retry. Copy any changes before closing.";
    }
    if (warning.textContent === message) return;
    warning.hidden = !message;
    warning.textContent = message;
  }

  function status() {
    if (!restored) return "Connecting to saved settings. Changes apply in this window until they can be saved.";
    if (!writable) return "Storage unavailable. Settings apply in this window but cannot be saved.";
    if (!workspace.online) return "Reconnect to save settings. Your choices still apply in this window.";
    if (capacity) return capacity;
    if (oversized) return "Drafts are too large to save settings. Shorten or clear a draft, then retry.";
    if (unsaved) {
      return "Couldn’t save drafts or chat settings. Your choices apply in this window but are not saved. "
        + "Archive changes may not survive closing. Retry saving before closing.";
    }
    return "";
  }

  function remember() {
    if (!workspace.online || !restored || !writable) return;
    const queue = queued.snapshot();
    const idleDrafts = idle.snapshot();
    capacity = queue.kind === "unsaved" ? queue.message : idle.warning();
    if (queue.kind === "unsaved") {
      draftWarning();
      return;
    }
    const snapshot = draftSnapshot(workspace, list.appearance(), list.chatSettings(), idleDrafts, queue.queues);
    oversized = new TextEncoder().encode(JSON.stringify(snapshot)).length > 760 * 1024;
    draftWarning();
    if (!oversized && !capacity) transmit({ kind: "remember", drafts: snapshot });
  }

  function report(failed: boolean) {
    unsaved = failed;
    draftWarning();
  }

  function restore(drafts: Drafts | null, failed: boolean) {
    writable = drafts !== null;
    report(failed);
    if (!restored && drafts) {
      // Keep text typed before Ready and reuse a draft recovered as a turn.
      const current = workspace.active;
      const saved = list.restore(drafts);
      const chat = current ?? saved;
      if (chat) selection = chat.id;
      const project = selectedProject();
      if (!chat && list.hasProject(project)) select(undefined, project);
      else select(chat);
      if (!chat && selection) rememberChat(selection);
    }
    restored = true;
    remember();
  }

  return {
    get restored() { return restored; },
    get writable() { return writable; },
    remember, restore, report, status,
    recovered(chat) {
      // Draft selection wins. A background restored turn never steals focus.
      if (workspace.active === chat || (!workspace.active && selectedChat() === chat.id)) select(chat);
    },
  };
}
