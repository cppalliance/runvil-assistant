// Scope: Shared capability policy (ComposerActions, ComposerBlock) and submit-key matching for Send, Queue, Stop, and draft controls.
// Excludes: Control DOM updates and event dispatch (composer.ts, composer-files.ts).
import { hasMessage, type Workspace } from "../chats/chat";
import type { Pending } from "../turns/pending-turn";
import type { SendKey } from "../protocol";
import { composerContents, fitsPrompt, samePlugins, type Outgoing } from "./follow-ups";

export function alternateFollowUpKey(
  event: Pick<KeyboardEvent, "key" | "isComposing" | "shiftKey" | "altKey" | "metaKey" | "ctrlKey">,
): boolean {
  return event.key === "Enter" && !event.isComposing && event.shiftKey && !event.altKey
    && event.ctrlKey !== event.metaKey;
}

// Resolve this at the keystroke, after composition, for sends and queued edits.
export function submitKey(
  event: Pick<KeyboardEvent, "key" | "isComposing" | "shiftKey" | "altKey" | "metaKey" | "ctrlKey">,
  preference: SendKey,
): boolean {
  return event.key === "Enter" && !event.isComposing && !event.shiftKey && !event.altKey && !event.metaKey
    && (event.ctrlKey || preference === "enter");
}

export type ComposerActions = {
  writable: boolean;
  running: boolean;
  send: "send" | "choose" | "stop" | "disabled" | "hidden";
  queue: "add" | "save" | "disabled" | "hidden";
  canEdit: boolean;
  canResume: boolean;
  canSteer: boolean;
  canAttach: boolean;
  canShare: boolean;
  canChoose: boolean;
  escapeStops: boolean;
  problem: string;
  sendReason: string;
  draftSteerReason: string;
};

export type ComposerBlock = { kind: "deletion" } | { kind: "archive"; reason: string };

// Both the visible affordance and the controller's last check use the actual draft.
export function draftSteerReason(
  { active, online }: Pick<Workspace, "active" | "online">,
  pending: Pending | undefined,
  block: ComposerBlock | undefined,
  message: Outgoing,
): string {
  if (block) return block.kind === "deletion" ? "Deletion is unconfirmed." : block.reason;
  if (!online) return "Reconnect to steer this response.";
  if (!active || !pending || pending.chat !== active) return "Steer is available during a response.";
  if (pending.stopping) return "Wait for this response to stop.";
  if (active.queue.editing) return "Save or cancel the queued edit first.";
  if (active.queue.steering) return "Wait for the pending instruction to be confirmed.";
  if (active.queue.references.length) return "Review the saved queued messages first.";
  if (active.queue.paused) return "Resume or clear the paused queue first.";
  if (active.queue.messages.length >= 8) return "You can queue up to 8 messages.";
  if (active.selection && active.selection.kind !== "ready") return "Resolve the attachment before steering.";
  if (message.files.length || message.quotes.length) return "Next turn only: queue messages with attachments or quotes.";
  if (!samePlugins(message.plugins, pending.plugins)) return "Next turn only: this message uses different plugins.";
  if (!hasMessage(message.prompt)) return "Write a message to steer this response.";
  if (!fitsPrompt(message.prompt)) return "Shorten your message to 64 KB or less.";
  return "";
}

// Buttons, menus, shortcuts and pasted input all ask the same question.
// A queued edit temporarily owns the composer, even after the turn ends.
export function composerActions(
  { active, online }: Workspace,
  pending: Pending | undefined,
  block: ComposerBlock | undefined,
  defaultModel: string,
  effortProblem: string,
): ComposerActions {
  const running = !!pending && pending.chat === active;
  const stopping = !!pending?.stopping;
  const selection = active?.selection;
  const blocked = !!selection && selection.kind !== "ready";
  const editing = !!active?.queue.editing;
  const blank = !active || (!hasMessage(active.text)
    && !selection?.files.some(file => file.payload.kind === "image"));
  const locked = !!block;
  const references = !!active?.queue.references.length;
  const problem = block?.kind === "deletion" ? "Deletion is unconfirmed. Reconnect or try deleting this chat again."
    : block?.reason ?? (online && !running ? effortProblem : "");
  const canStop = online && running && !stopping;
  const canSend = online && !running && !locked && !blocked && !problem && !blank;
  const showQueue = editing || (running && !stopping && !blank && !active.queue.paused);
  const send = canStop ? "stop" : editing && !running ? "hidden" : !canSend ? "disabled"
    : active.model || defaultModel ? "send" : "choose";
  const sendReason = send !== "disabled" ? "" : running
    ? !online ? "Reconnect to stop this response." : "Stopping response…"
    : locked ? problem : !online ? "Reconnect to send this message."
    : selection?.kind === "reading" ? "Wait for files to finish reading."
    : selection?.kind === "failed" ? `${selection.message} Dismiss the error and attach the file again.`
    : problem || "Write a message or attach an image.";

  return {
    writable: !locked,
    running,
    problem,
    send,
    sendReason,
    draftSteerReason: active ? draftSteerReason({ active, online }, pending, block, composerContents(active))
      : "Steer is available during a response.",
    queue: !showQueue ? "hidden" : blocked || blank || locked || (!online && !editing) ? "disabled"
      : editing ? "save" : "add",
    canEdit: !!active && !locked && !editing && !blocked,
    canResume: online && !running && !locked && !problem && !references,
    canSteer: canStop && !locked && !references,
    canAttach: !locked && selection?.kind !== "reading",
    canShare: !running && !editing && !locked,
    canChoose: !locked && !running,
    escapeStops: canStop && !pending.view.activity.approval,
  };
}
