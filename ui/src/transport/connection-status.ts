// Scope: Connection status banner (#connection) DOM controller for offline text, background-chat activity, and cross-chat approval jump.
// Excludes: WebSocket lifecycle and backoff (connection.ts), approval card rendering (turns/activity.ts), and offline label selection (app.ts).

import type { Chat } from "../chats/chat";
import type { Pending } from "../turns/pending-turn";

type Status = {
  online: boolean;
  active: Chat | undefined;
  live: readonly Pending[];
  offlineLabel: string;
};

// Resolve the current waiting chat when activated; a displayed label can
// outlive its request during reconnect or while another chat finishes.
function approvalShortcut(
  waiting: () => Chat | undefined,
  select: (chat: Chat) => void,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "approval-jump";
  button.setAttribute("aria-keyshortcuts", "Control+Alt+A");
  button.onclick = () => {
    const chat = waiting();
    if (button.isConnected && chat) select(chat);
  };
  return button;
}

export function connectionStatus(
  status: HTMLElement,
  current: () => Status,
  select: (chat: Chat) => void,
): { sync: () => void } {
  const jump = approvalShortcut(() => {
    const { active, live } = current();
    return live.find(turn => turn.chat !== active && turn.view.activity.approval)?.chat;
  }, select);

  return {
    sync() {
      const { online, active, live, offlineLabel } = current();
      const waiting = live.find(turn => turn.chat !== active && turn.view.activity.approval);
      const approval = waiting?.view.activity.approval?.ariaLabel ?? null;
      const elsewhere = online && live.some(turn => turn.chat !== active);
      if (elsewhere && approval) {
        const label = approval + " · Ctrl+Alt+A";
        if (jump.textContent !== label) jump.textContent = label;
        if (status.firstChild !== jump) status.replaceChildren(jump);
      } else if (!online) {
        status.textContent = offlineLabel;
      } else if (elsewhere) {
        status.textContent = "Working in another chat";
      } else {
        status.textContent = "";
      }
    },
  };
}
