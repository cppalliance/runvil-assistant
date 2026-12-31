import { hasMessage, type Workspace } from "./chat";
import type { Pending } from "./pending-turn";
import type { SendKey } from "./protocol";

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
};

// Buttons, menus, shortcuts and pasted input all ask the same question.
// A queued edit temporarily owns the composer, even after the turn ends.
export function composerActions(
  { active, online }: Workspace, pending: Pending | undefined,
  deleting: boolean, defaultModel: string, effortProblem: string,
): ComposerActions {
  const running = !!pending && pending.chat === active;
  const stopping = !!pending?.stopping;
  const selection = active?.selection;
  const blocked = !!selection && selection.kind !== "ready";
  const editing = !!active?.queue.editing;
  const blank = !active || (!hasMessage(active.text)
    && !selection?.files.some(file => file.payload.kind === "image"));
  const problem = deleting ? "Deletion is unconfirmed. Reconnect or try deleting this chat again."
    : online && !running ? effortProblem : "";
  const canStop = online && running && !stopping;
  const canSend = online && !running && !blocked && !problem && !blank;
  const showQueue = editing || (running && !stopping && !blank && !active.queue.paused);

  return {
    writable: !deleting, running, problem,
    send: canStop ? "stop" : editing && !running ? "hidden" : !canSend ? "disabled"
      : active.model || defaultModel ? "send" : "choose",
    queue: !showQueue ? "hidden" : blocked || blank || deleting || (!online && !editing) ? "disabled"
      : editing ? "save" : "add",
    canEdit: !!active && !deleting && !editing && !blocked,
    canResume: online && !running && !problem,
    canSteer: canStop,
    canAttach: !deleting && selection?.kind !== "reading",
    canShare: !running && !editing && !deleting,
    canChoose: !deleting && !running,
    escapeStops: canStop && !pending.view.activity.approval,
  };
}
