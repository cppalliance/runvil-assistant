import type { Chat, Workspace } from "./chat";
import { reportedUsage } from "./context";
import type { Usage } from "./context";
import { sendTurn } from "./follow-up-sync";
import type { Outgoing, QueuedMessage, StartResult, Submission } from "./follow-ups";
import { displayTurn, rebuildTurn, showReply } from "./pending-turn";
import type { Pending } from "./pending-turn";
import type { Command, Draft, Hello, Resume, ServerEvent, TurnEvent, TurnInput } from "./protocol";
import { markUnread } from "./sidebar";
import { interruptedTurn, rememberStop, rememberTurn } from "./turn-recovery";

type Ready = Extract<ServerEvent, { kind: "ready" }>;
type Incoming = TurnEvent | Extract<ServerEvent, { kind: "steerRejected" }>;

type Host = {
  transmit: (command: Command) => boolean;
  refresh: () => void;
  addChat: (draft: Draft) => Chat;
  modelFor: (chat: Chat) => string | undefined;
  restorePrompt: (turn: Pending) => boolean;
  retractRetryDraft: (turn: Pending) => void;
  showContext: (usage?: Usage) => void;
  usedModel: (model: string, level: string | null) => void;
  shouldFollow: () => boolean;
  transcript: HTMLElement;
  messages: { append: (row: HTMLElement) => void };
  prompt: HTMLTextAreaElement;
};

export type TurnController = {
  readonly current: Pending | undefined;
  submit: (chat: Chat, message: Outgoing) => boolean;
  stopTurn: () => void;
  steerQueued: (message: QueuedMessage) => void;
  resumeQueue: () => void;
  rememberFollowUp: () => void;
  refreshFollowUps: () => void;
  ready: (event: Ready) => Chat | undefined;
  receive: (event: Incoming) => void;
  disconnected: () => void;
  recovery: (restored: boolean) => Omit<Hello, "token">;
};

export function turnController(workspace: Workspace, host: Host): TurnController {
  const { transmit, refresh, transcript, prompt } = host;
  let pending: Pending | undefined;

  function stopTurn() {
    if (!pending || pending.chat !== workspace.active || pending.stopping) return;
    pending.stopping = "requested";
    rememberStop(pending.key);
    transmit({ kind: "stop", key: pending.key });
    pending.view.activity.stop();
    refresh();
  }

  function rememberFollowUp() {
    if (!pending || !workspace.online) return;
    const { chat, followUp, retryDraft } = pending;
    followUp.remember(chat.queue.snapshot(chat.text), transmit, retryDraft);
  }

  function refreshFollowUps() {
    rememberFollowUp();
    refresh();
  }

  function steerQueued(message: QueuedMessage) {
    if (!pending || !workspace.active || pending.chat !== workspace.active || pending.stopping || !workspace.online) return;
    const { key } = pending;
    workspace.active.queue.steer(message, (request, text) => transmit({ kind: "steer", key, request, text }));
    refresh();
  }

  function nextFollowUp(chat: Chat, resume = false) {
    if (!chat.queue.messages.length) return;
    chat.queue.advance(chat.text, resume, submission => startTurn(chat, submission));
    refresh();
  }

  // A queued turn can start in another chat. Appending it must not clear
  // the live composer, switch threads, or move the user's reading position.
  function startTurn(chat: Chat, submission: Submission): StartResult {
    const model = host.modelFor(chat);
    if (pending || !workspace.online || !model) return "unavailable";
    const id = crypto.randomUUID();
    const { message, fromQueue, remaining } = submission;
    const { prompt: text, files, quotes } = message;
    const input: TurnInput = {
      thread: chat.id, project: chat.project, id, model, effort: chat.effort,
      mcp: fromQueue ? null : chat.mcp ?? null, instructions: fromQueue ? null : chat.instructions ?? null,
      prompt: text, quotes, files: files.map(file => file.payload),
    };
    const result = sendTurn(input, submission, transmit);
    if (result !== "sent") return result;
    rememberTurn(input);
    attach(displayTurn(chat, message, input, remaining));
    return "sent";
  }

  function attach(current: Pending) {
    pending = current;
    if (current.chat !== workspace.active) return;
    markUnread(current.chat.button, false);
    transcript.hidden = false;
    host.messages.append(current.view.row);
  }

  function releaseTurn() {
    if (!pending) return;
    pending.chat.queue.endTurn();
    pending = undefined;
    rememberTurn(null);
    refresh();
  }

  function interrupt(label: string, restore = true) {
    if (!pending) return;
    const { view, chat } = pending;
    chat.queue.pause(pending.stopping !== undefined || label === "Stopped");
    view.activity.end(label);
    view.finish(label);
    if (restore) host.restorePrompt(pending);
    releaseTurn();
  }

  // A late answer or Stopped may already be in the replay. Only a turn
  // still pending after its final replay item needs cancellation again.
  function retryStop() {
    if (!pending?.replay || pending.seen !== pending.replay.through) return;
    if (pending.stopping !== "replay" && pending.stopping !== "restored") return;
    // A retry recovered from storage must be spent before it is sent.
    // Same-window retries are already bounded by the in-memory state.
    if (!rememberStop(null) && pending.stopping === "restored") {
      delete pending.stopping;
      pending.view.activity.resume(pending.replay.approval, true);
      refresh();
      return;
    }
    pending.stopping = "retried";
    transmit({ kind: "stop", key: pending.key });
  }

  function resumeTurn(resume: Resume | null) {
    if (!pending) return;
    if (!resume || pending.key.id !== resume.id) {
      // The prompt was already offered at disconnect and may have been cleared.
      interrupt("Connection lost. The request may have completed.", false);
      return;
    }
    const { chat, view } = pending;
    const follow = chat === workspace.active && host.shouldFollow();
    chat.queue.reconcileSteering(resume.steering);
    rememberFollowUp();
    host.retractRetryDraft(pending);
    // The server streams any missed items and a fresh preview. Keep the
    // completed activity nodes and their disclosure state intact.
    view.answer.replaceChildren();
    pending.replay = resume;
    if (pending.stopping && pending.stopping !== "retried") {
      if (pending.stopping === "requested") pending.stopping = "replay";
      view.activity.stop();
      retryStop();
    } else {
      // If the retry was also lost, leave Stop available to the user.
      delete pending.stopping;
      view.activity.resume(resume.approval, pending.seen === resume.through);
    }
    if (follow) transcript.scrollTop = transcript.scrollHeight;
  }

  function receive(event: Incoming) {
    if (!pending || event.id !== pending.key.id) return;
    if (event.kind === "steerRejected") {
      // Rejections are socket responses, never part of the replay cursor.
      pending.chat.queue.rejectSteering(event.request, event.message);
      refresh();
      return;
    }
    if (event.kind !== "preview" && event.kind !== "toolProgress") pending.seen++;
    if (pending.replay && pending.seen > pending.replay.through) delete pending.replay;
    const follow = pending.chat === workspace.active && host.shouldFollow();
    const { view, key } = pending;
    switch (event.kind) {
      case "permission":
        view.activity.permission(event, event.automatic
          || (pending.replay && (pending.replay.approval?.step !== event.step
            || pending.replay.approval.request !== event.request)) ? undefined : decision => {
          if (!pending || pending.key !== key || pending.chat !== workspace.active || pending.stopping || !workspace.online) return false;
          const ok = transmit({ kind: "decide", key: pending.key, step: event.step, request: event.request, decision });
          if (ok) {
            refresh();
            prompt.focus();
          }
          return ok;
        });
        if (pending.stopping) view.activity.stop();
        refresh();
        break;
      case "steered": {
        const { chat } = pending;
        chat.queue.consume(event.request, event.text);
        // A failed turn leaves no model history. Keep accepted corrections in
        // its retry copy, separate from the transcript and any newer draft.
        pending.prompt += "\n\n" + event.text;
        chat.history.record(event.text);
        view.steer(event.text);
        refreshFollowUps();
        break;
      }
      case "toolStarted":
        view.activity.toolStarted(event, !pending.replay || pending.seen === pending.replay.through);
        if (pending.stopping) view.activity.stop();
        break;
      case "permissionResolved":
        view.activity.permissionResolved(event, !pending.replay || pending.seen === pending.replay.through);
        if (pending.stopping) view.activity.stop();
        refresh();
        break;
      case "toolProgress":
        view.activity.toolProgress(event, !pending.replay || pending.seen === pending.replay.through);
        if (pending.stopping) view.activity.stop();
        break;
      case "started":
        view.activity.started(event.step, !pending.replay || pending.seen === pending.replay.through);
        if (pending.stopping) view.activity.stop();
        refresh();
        break;
      case "output":
        view.activity.output(event);
        refresh();
        break;
      case "blocked":
        view.activity.blocked(event.reason);
        break;
      case "update":
        view.answer.replaceChildren();
        view.activity.update(event.text);
        pending.usage = reportedUsage(pending.model, event);
        if (pending.chat === workspace.active) host.showContext(pending.usage);
        break;
      case "preview":
        view.answer.append(event.text);
        break;
      case "answer": {
        const { chat, stopping } = pending;
        host.usedModel(pending.model, pending.effort);
        showReply(pending, event, workspace.active);
        if (stopping || event.partial) chat.queue.pause(stopping !== undefined);
        releaseTurn();
        nextFollowUp(chat);
        break;
      }
      case "stopped":
        interrupt("Stopped");
        break;
      case "failed":
        interrupt(event.message);
        break;
    }
    retryStop();
    if (follow) transcript.scrollTop = transcript.scrollHeight;
  }

  return {
    get current() { return pending; },
    submit(chat, message) {
      if (chat !== workspace.active) return false;
      const sent = chat.queue.submit(message, submission => startTurn(chat, submission));
      if (!sent) refresh();
      return sent;
    },
    stopTurn, steerQueued, rememberFollowUp, refreshFollowUps, receive,
    resumeQueue() {
      if (!workspace.active || !workspace.online || pending) return;
      nextFollowUp(workspace.active, true);
      prompt.focus();
    },
    ready(event) {
      const restored = event.restore ? rebuildTurn(event.restore, host.addChat) : undefined;
      if (restored) attach(restored);
      if (!event.resume) rememberTurn(null);
      resumeTurn(event.resume);
      return restored?.chat;
    },
    disconnected() {
      if (!pending) return;
      pending.followUp.disconnected();
      pending.chat.queue.pause(pending.stopping !== undefined);
      pending.view.activity.suspend();
      pending.retryDraft ||= host.restorePrompt(pending);
    },
    recovery(restored) {
      if (pending) return { recover: pending.key, seen: pending.seen, restore: false };
      const recover = restored ? null : interruptedTurn();
      return { recover, seen: 0, restore: recover !== null };
    },
  };
}
