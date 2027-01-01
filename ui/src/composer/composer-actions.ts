// Scope: Shared capability policy (ComposerActions, ComposerBlock) and submit-key matching for Send, Queue, Stop, and draft controls.
// Excludes: Control DOM updates and event dispatch (composer.ts, composer-files.ts).
import { hasMessage, type Workspace } from "../chats/chat";
import type { Pending } from "../turns/pending-turn";
import type { SendKey } from "../protocol";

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
};

export type ComposerBlock = { kind: "deletion" } | { kind: "archive"; reason: string };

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
