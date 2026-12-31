import type { Chat } from "../chats/chat";

// Resolve the current waiting chat when activated; a displayed label can
// outlive its request during reconnect or while another chat finishes.
export function approvalShortcut(waiting: () => Chat | undefined, select: (chat: Chat) => void): HTMLButtonElement {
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
