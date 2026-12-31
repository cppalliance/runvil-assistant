// Scope: Exact-target next-unread-chat command selection in newest-first workspace order with wraparound.
// Excludes: Global shortcuts and command palette UI (shell/shortcuts.ts, shell/command-palette.ts) and read state (read-state.ts).
import type { Chat, Workspace } from "./chat";
import type { PaletteCommand } from "../shell/command-palette";

// Follow the existing newest-first chat order, including folded and paginated rows.
// The command names one target: later changes may cancel it, never redirect it.
export function nextUnreadCommand(
  workspace: Pick<Workspace, "active" | "chats">,
  archived: (id: string) => boolean,
  select: (chat: Chat) => void,
): PaletteCommand | undefined {
  const eligible = (chat: Chat) => chat !== workspace.active && !archived(chat.id)
    && chat.button.classList.contains("unread");
  const ordered = workspace.chats.slice().reverse();
  const start = workspace.active ? ordered.indexOf(workspace.active) + 1 : 0;
  const target = [...ordered.slice(start), ...ordered.slice(0, start)].find(eligible);
  if (!target) return;
  return {
    id: "unread:" + target.id,
    title: "Open next unread chat: " + (target.button.textContent || "New chat"),
    run() {
      if (workspace.chats.includes(target) && eligible(target)) select(target);
    },
  };
}
