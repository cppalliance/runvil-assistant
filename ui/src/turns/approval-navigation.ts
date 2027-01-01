// Scope: Captured current-first and next-chat navigation to exact live approval cards.
// Excludes: Approval decisions, turn execution, composer selection, and global key dispatch.
import type { Chat, Workspace } from "../chats/chat";
import type { Pending } from "./pending-turn";

export interface ApprovalNavigationAction {
  readonly id: string;
  readonly title: string;
  run(): void;
}

type Live = Pick<Pending, "key" | "chat" | "review" | "stopping" | "replay" | "seen" | "view">;

export function approvalNavigator(
  workspace: Pick<Workspace, "active" | "chats" | "online">,
  turns: () => readonly Live[],
  select: (chat: Chat) => void,
): { review: () => ApprovalNavigationAction | undefined; next: () => ApprovalNavigationAction | undefined } {
  // Palette availability is re-read after its dialog closes. An action ID must
  // retain object identity as well as wire keys across that handoff.
  const identities = new WeakMap<object, number>();
  let serial = 0;
  const identity = (value: object) => {
    let token = identities.get(value);
    if (token === undefined) { token = ++serial; identities.set(value, token); }
    return token;
  };
  const eligible = (turn: Live) => workspace.online && workspace.chats.includes(turn.chat)
    && !turn.stopping && !!turn.review && !!turn.view.activity.approval
    && (!turn.replay || turn.seen >= turn.replay.through);
  const blocked = () => document.body.hasAttribute("data-starting")
    || !!document.querySelector("dialog[open], :popover-open");
  const usable = (card: HTMLElement) => card.isConnected && card.checkVisibility({ visibilityProperty: true })
    && !card.closest("[hidden], [inert], :disabled");

  function offer(next: boolean): ApprovalNavigationAction | undefined {
    const live = turns();
    const ordered = workspace.chats.slice().reverse();
    const active = workspace.active;
    const start = active ? ordered.indexOf(active) + 1 : 0;
    const cycle = [...ordered.slice(start), ...ordered.slice(0, start)];
    const candidates = next ? cycle : active ? [active, ...ordered] : ordered;
    const pending = candidates.map(chat => live.find(turn => turn.chat === chat && eligible(turn))).find(turn => !!turn);
    const review = pending?.review;
    const card = pending?.view.activity.approval;
    if (!pending || !review || !card) return;
    const { chat } = pending;
    const { thread, id } = pending.key;
    const { step, request } = review;
    const current = () => turns().includes(pending) && pending.chat === chat && eligible(pending)
      && pending.key.thread === thread && pending.key.id === id
      && pending.review?.step === step && pending.review.request === request
      && pending.view.activity.approval === card;
    return {
      id: JSON.stringify([identity(pending), identity(chat), identity(card), thread, id, step, request]),
      title: (next ? "Next approval: " : "Review approval: ") + (chat.button.textContent || "New chat"),
      run() {
        if (blocked() || !current()) return;
        // Selection synchronously captures the actual departing draft. A stale
        // offer never restores an offer-time origin or redirects to another review.
        if (workspace.active !== chat || !usable(card)) select(chat);
        if (blocked() || workspace.active !== chat || !current() || !usable(card)) return;
        card.scrollIntoView({ block: "nearest" });
        card.focus({ preventScroll: true });
      },
    };
  }
  return { review: () => offer(false), next: () => offer(true) };
}
