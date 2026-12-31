// Scope: DOM read-state projection, chat unread menu actions, read-state notice banner, and window/dialog visibility observers.
// Excludes: Revision-bound read-state controller (read-state.ts) and button aria-description assembly (sidebar.ts).
import type { Chat, Workspace } from "./chat";
import { readStateController, type ReadStates, type ReadStateHost } from "./read-state";
import { markUnread, type ChatActions } from "./sidebar";

export function chatReadActions(
  get: () => Chat | undefined,
  state: Pick<ReadStates, "state" | "mark" | "captureRead">,
): Pick<ChatActions, "unreadReason" | "unreadAction" | "markUnread"> {
  return {
    unreadReason: () => {
      const chat = get();
      return chat ? state.state(chat.id).disabledReason : null;
    },
    unreadAction() {
      const chat = get();
      if (!chat) return;
      const unread = chat.button.classList.contains("unread");
      const batch = unread ? state.captureRead([chat.id]) : undefined;
      return {
        label: unread ? "Mark as read" : "Mark as unread",
        run() {
          if (get() !== chat) return;
          if (batch) batch.run();
          else state.mark(chat.id, "unread");
        },
      };
    },
    markUnread() {
      const chat = get();
      if (chat) state.mark(chat.id, "unread");
    },
  };
}

// Content readiness belongs to rendered(key). A selected chat can be exposed
// while its empty transcript is still hidden during history loading.
export function readViewVisible(
  chat: Chat | undefined,
  transcript: HTMLElement,
  main: HTMLElement,
  overlay: boolean,
): boolean {
  return !!chat && transcript.contains(chat.body) && main.checkVisibility() && !main.inert
    && !document.hidden && document.hasFocus() && !overlay && !document.querySelector("dialog[open]");
}

export function readStateView(workspace: Workspace, transcript: HTMLElement, host: {
  transmit: ReadStateHost["transmit"];
  caughtUp: ReadStateHost["caughtUp"];
  historyError: ReadStateHost["historyError"];
  overlay: () => boolean;
  refresh: () => void;
  reconnect: () => void;
  retry: HTMLButtonElement;
  prompt: HTMLTextAreaElement;
}): ReadStates {
  const main = transcript.closest("main");
  if (!main) throw new Error("Missing chat surface");
  const notice = document.createElement("div");
  notice.id = "read-state-notice";
  notice.className = "window-notice";
  notice.hidden = true;
  const label = document.createElement("span");
  label.role = "status";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Dismiss";
  dismiss.ariaLabel = "Dismiss read-state notice";
  notice.append(label, dismiss);
  document.body.append(notice);
  const controller = readStateController({
    ...host,
    view: () => ({
      thread: workspace.active?.id ?? null,
      visible: readViewVisible(workspace.active, transcript, main, host.overlay()),
    }),
    label: thread => workspace.chats.find(chat => chat.id === thread)?.button.textContent || "Chat",
    changed() {
      sync();
      host.refresh();
    },
  });
  dismiss.onclick = controller.dismissNotice;
  host.retry.onclick = () => {
    host.reconnect();
    host.prompt.focus();
  };
  function sync() {
    controller.sync();
    for (const chat of workspace.chats) {
      const state = controller.state(chat.id);
      const attention = state.attention === "reminder"
        ? "Marked unread"
        : state.attention === "result" ? "Unread" : "";
      const status = state.pending
        ? "Saving read state"
        : state.unconfirmed
          ? "Read state not confirmed"
          : state.availability === "ready" ? "" : state.disabledReason;
      const unread = state.attention === "result" || state.attention === "reminder";
      markUnread(chat.button, unread, [attention, status].filter(Boolean).join(" · "));
    }
    const current = controller.notice;
    notice.hidden = !current;
    label.textContent = current?.message ?? "";
    const parent = document.querySelector("dialog[open]") ?? document.body;
    if (notice.parentElement !== parent) parent.append(notice);
    if (host.caughtUp()) {
      host.retry.hidden = !workspace.chats.some(chat => {
        const state = controller.state(chat.id);
        return state.unconfirmed || (state.availability === "unavailable" && state.attention !== null);
      });
      host.retry.title = host.retry.hidden ? "" : "Reconnect to check read state without changing this draft.";
    }
  }
  window.addEventListener("blur", sync);
  window.addEventListener("focus", sync);
  document.addEventListener("visibilitychange", sync);
  // Native modal dialogs can open without refreshing the composer. Observe
  // only their open state so they cancel waiting intent before the next event.
  const dialogs = new MutationObserver(sync);
  for (const dialog of document.querySelectorAll("dialog")) {
    dialogs.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  }
  return { ...controller, get notice() { return controller.notice; }, sync };
}
