import type { Workspace } from "../chats/chat";
import type { Pending } from "./pending-turn";
import type { Command, Resume } from "../protocol";
import { forgetStop } from "./turn-recovery";

type Host = {
  transmit: (command: Command) => boolean;
  refresh: () => void;
  rememberFollowUp: (pending: Pending) => void;
  workspace: Workspace;
  transcript: HTMLElement;
  host: { shouldFollow: () => boolean; retractRetryDraft: (pending: Pending) => void };
};

// Only a still-pending exact turn can spend its own remaining Stop retry.
export function retryStop(pending: Pending, host: Host): void {
  if (!pending.replay || pending.seen !== pending.replay.through) return;
  if (pending.stopping !== "replay" && pending.stopping !== "restored") return;
  if (!forgetStop(pending.key) && pending.stopping === "restored") {
    delete pending.stopping;
    pending.view.activity.resume(pending.replay, true);
    host.refresh();
    return;
  }
  pending.stopping = "retried";
  host.transmit({ kind: "stop", key: pending.key });
}

export function resumeTurn(pending: Pending, resume: Resume, state: Host): void {
  const { workspace, host, transcript } = state;
  const { chat, view } = pending;
  const follow = chat === workspace.active && host.shouldFollow();
  chat.queue.reconcileSteering(resume.steering);
  state.rememberFollowUp(pending);
  host.retractRetryDraft(pending);
  // Replayed previews replace only this turn's provisional answer. Preserve
  // completed activity nodes and their disclosure state across reconnection.
  view.answer.replaceChildren();
  pending.replay = resume;
  view.activity.resume(resume, pending.seen === resume.through);
  if (pending.stopping && pending.stopping !== "retried") {
    if (pending.stopping === "requested") pending.stopping = "replay";
    view.activity.stop();
    retryStop(pending, state);
  } else {
    delete pending.stopping;
  }
  if (follow) transcript.scrollTop = transcript.scrollHeight;
}
