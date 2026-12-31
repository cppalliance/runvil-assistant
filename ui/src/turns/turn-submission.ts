import type { Chat } from "../chats/chat";
import { buildTurnInput, sendTurn } from "../composer/follow-up-sync";
import type { StartResult, Submission } from "../composer/follow-ups";
import type { idleDrafts } from "../composer/idle-drafts";
import { displayTurn, type Pending } from "./pending-turn";
import type { Command } from "../protocol";
import type { QueuedDrafts } from "../composer/queued-drafts";
import { rememberTurn } from "./turn-recovery";

// A queued turn may start in another chat. A failed socket write leaves its
// receipt, pending-turn marker and display untouched; sending proves no admission.
export function turnSubmission(host: {
  modelFor: (chat: Chat) => string | undefined;
  idle: Pick<ReturnType<typeof idleDrafts>, "submission" | "sent">;
  queued: Pick<QueuedDrafts, "submitted">;
  transmit: (command: Command) => boolean;
  attach: (pending: Pending) => void;
}): (chat: Chat, submission: Submission) => StartResult {
  return (chat, submission) => {
    const model = host.modelFor(chat);
    if (!model) return "unavailable";
    const { message, fromQueue, remaining } = submission;
    const id = fromQueue ? message.id : host.idle.submission(chat);
    const input = buildTurnInput(chat, submission, id, model);
    const result = sendTurn(input, submission, host.transmit);
    if (result !== "sent") return result;
    if (fromQueue) host.queued.submitted(chat.id, message);
    else host.idle.sent({ thread: chat.id, id });
    rememberTurn(input);
    host.attach(displayTurn(chat, message, input, remaining));
    return "sent";
  };
}
