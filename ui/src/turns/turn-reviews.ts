import type { Pending } from "./pending-turn";
import type { Command, TurnEvent } from "../protocol";

type ReviewEvent = Extract<TurnEvent, { kind: "permission" | "permissionResolved" | "approvalsForTurn" }>;
type Host = {
  canDecide: (pending: Pending) => boolean;
  transmit: (command: Command) => boolean;
  refresh: () => void;
  prompt: HTMLTextAreaElement;
};

// Keep the exact pending review and its dispatch guard together. Socket send
// success resolves neither the request nor the permission for the whole turn.
export function turnReview(pending: Pending, event: ReviewEvent, host: Host): void {
  const { view, replay } = pending;
  switch (event.kind) {
    case "permission": {
      const current = !event.automatic && (!replay || (replay.approval?.step === event.step
        && replay.approval.request === event.request));
      if (current) pending.review = { step: event.step, request: event.request };
      view.activity.permission(event, !current ? undefined : decision => {
        if (!host.canDecide(pending) || pending.review?.step !== event.step
          || pending.review.request !== event.request) return false;
        const ok = host.transmit({ kind: "decide", key: pending.key, step: event.step, request: event.request, decision });
        if (ok) {
          host.refresh();
          host.prompt.focus();
        }
        return ok;
      });
      break;
    }
    case "permissionResolved":
      if (pending.review?.step === event.step && pending.review.request === event.request) delete pending.review;
      view.activity.permissionResolved(event, !replay || pending.seen === replay.through);
      break;
    case "approvalsForTurn":
      view.activity.approvalsForTurn(event, !replay);
      break;
  }
  if (pending.stopping) view.activity.stop();
  host.refresh();
}
