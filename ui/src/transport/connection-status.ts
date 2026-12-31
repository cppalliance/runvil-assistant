import { approvalShortcut } from "../turns/approval-jump";
import type { Chat } from "../chats/chat";
import type { Pending } from "../turns/pending-turn";

type Status = { online: boolean; active: Chat | undefined; live: readonly Pending[]; offlineLabel: string };

export function connectionStatus(status: HTMLElement, current: () => Status, select: (chat: Chat) => void): { sync: () => void } {
  const jump = approvalShortcut(() => {
    const { active, live } = current();
    return live.find(turn => turn.chat !== active && turn.view.activity.approval)?.chat;
  }, select);
  return { sync() {
    const { online, active, live, offlineLabel } = current();
    const waiting = live.find(turn => turn.chat !== active && turn.view.activity.approval);
    const approval = waiting?.view.activity.approval?.ariaLabel ?? null;
    const elsewhere = online && live.some(turn => turn.chat !== active);
    if (elsewhere && approval) {
      const label = approval + " · Ctrl+Alt+A";
      if (jump.textContent !== label) jump.textContent = label;
      if (status.firstChild !== jump) status.replaceChildren(jump);
    } else status.textContent = !online ? offlineLabel : elsewhere ? "Working in another chat" : "";
  } };
}
