import type { Chat, Workspace } from "./chat";
import { reportedUsage, type Usage } from "./context";
import { confirmsSubmittedInput, type idleDrafts } from "./idle-drafts";
import { finishInterruptedAnswer, showInterruptedAnswer } from "./interrupted-answer";
import { resumeTurn, retryStop } from "./turn-replay";
import { turnSubmission } from "./turn-submission";
import { samePlugins, type Outgoing, type QueuedMessage } from "./follow-ups";
import { rebuildTurn, showReply, type Pending } from "./pending-turn";
import { MAX_RECOVERED_CHATS, type Command, type Draft, type Hello, type Recovery, type ServerEvent, type TurnKey, type TurnNotification } from "./protocol";
import type { QueuedDrafts } from "./queued-drafts";
import { forgetTurn, interruptedTurns, rememberStop } from "./turn-recovery";
type Resumed = Extract<ServerEvent, { kind: "resumed" }>;
type Incoming = TurnNotification | Extract<ServerEvent, { kind: "steerRejected" }>;
type Host = {
  idle: Pick<ReturnType<typeof idleDrafts>, "submission" | "sent" | "observed">;
  queued: Pick<QueuedDrafts, "submitted" | "observedInput" | "observedSteered" | "recovered" | "references">;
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
  rendered: (key: TurnKey, source: "live" | "replay") => void;
};

export type TurnController = {
  readonly current: Pending | undefined;
  readonly all: Pending[];
  readonly recovering: boolean;
  submit: (chat: Chat, message: Outgoing) => boolean;
  stopTurn: () => void;
  steerQueued: (message: QueuedMessage) => void;
  resumeQueue: () => void;
  rememberFollowUp: () => void;
  refreshFollowUps: () => void;
  ready: (active: TurnKey[]) => void;
  resumed: (event: Resumed) => Chat | undefined;
  receive: (event: Incoming) => void;
  disconnected: () => void;
  recovery: (restored: boolean) => Omit<Hello, "token" | "history">;
};

export function turnController(workspace: Workspace, host: Host): TurnController {
  const { transmit, refresh, transcript, prompt } = host;
  const turns = new Map<string, Pending>();
  const recovering = new Map<string, Recovery>();
  const recoveryDrafts = new Map<string, string>();
  const selected = () => workspace.active && turns.get(workspace.active.id);

  function stopTurn() {
    const pending = selected();
    if (!pending || pending.chat !== workspace.active || pending.stopping) return;
    pending.stopping = "requested";
    rememberStop(pending.key);
    transmit({ kind: "stop", key: pending.key });
    pending.view.activity.stop();
    refresh();
  }

  function rememberFollowUp(pending = selected()) {
    if (!pending || !workspace.online) return;
    const { chat, followUp, retryDraft } = pending;
    followUp.remember(chat.queue.snapshot(chat.text), transmit, retryDraft);
  }

  function refreshFollowUps() {
    for (const pending of turns.values()) rememberFollowUp(pending);
    refresh();
  }

  function steerQueued(message: QueuedMessage) {
    const pending = selected();
    if (!pending || !workspace.active || pending.chat !== workspace.active || pending.stopping || !workspace.online) return;
    if (!samePlugins(message.plugins, pending.plugins)) return;
    const { key } = pending;
    workspace.active.queue.steer(message, (request, text) => {
      if (!transmit({ kind: "steer", key, request, text })) return false;
      host.queued.submitted(key.thread, message);
      return true;
    });
    refresh();
  }

  function nextFollowUp(chat: Chat, resume = false) {
    if (!chat.queue.messages.length) return;
    chat.queue.advance(chat.text, resume, submission => startTurn(chat, submission));
    refresh();
  }

  const startTurn = turnSubmission({ ...host, attach, modelFor: chat =>
    turns.has(chat.id) || turns.size >= MAX_RECOVERED_CHATS || !workspace.online ? undefined : host.modelFor(chat) });

  function attach(current: Pending) {
    turns.set(current.key.thread, current);
    if (current.chat !== workspace.active) return;
    transcript.hidden = false;
    host.messages.append(current.view.row);
  }

  function releaseTurn(pending: Pending) {
    pending.chat.queue.endTurn();
    turns.delete(pending.key.thread);
    forgetTurn(pending.key);
    refresh();
  }

  function interrupt(pending: Pending, label: string, restore = true, outcome: Chat["lastOutcome"] = "Interrupted") {
    const { view, chat } = pending;
    chat.lastOutcome = outcome;
    chat.queue.pause(pending.stopping !== undefined || label === "Stopped");
    view.activity.end(label);
    if (!finishInterruptedAnswer(view, label)) view.finish(label);
    if (restore && !unconfirmedQueue(pending)) host.restorePrompt(pending);
    releaseTurn(pending);
  }

  const replayHost = { transmit, refresh, rememberFollowUp, workspace, transcript, host };
  function unconfirmedQueue(pending: Pending) {
    return host.queued.references(pending.key.thread).some(value => value.message.id === pending.key.id);
  }

  function receive(incoming: Incoming) {
    const pending = turns.get(incoming.key.thread);
    if (!pending || incoming.key.id !== pending.key.id) return;
    const event = incoming.kind === "turn" ? incoming.event : incoming;
    if (event.kind === "steerRejected") {
      // Rejections are socket responses, never part of the replay cursor.
      pending.chat.queue.rejectSteering(event.request, event.message);
      refresh();
      return;
    }
    if (confirmsSubmittedInput(event)) {
      host.idle.observed(pending.key);
      host.queued.observedInput(pending.key);
    }
    if (event.kind !== "preview" && event.kind !== "toolProgress") pending.seen++;
    if (pending.replay && pending.seen > pending.replay.through) delete pending.replay;
    const follow = pending.chat === workspace.active && host.shouldFollow();
    const { view, key } = pending;
    switch (event.kind) {
      case "permission":
        if (!event.automatic && (!pending.replay || (pending.replay.approval?.step === event.step
          && pending.replay.approval.request === event.request))) pending.review = { step: event.step, request: event.request };
        view.activity.permission(event, event.automatic
          || (pending.replay && (pending.replay.approval?.step !== event.step
            || pending.replay.approval.request !== event.request)) ? undefined : decision => {
          if (turns.get(key.thread) !== pending || pending.chat !== workspace.active || pending.stopping || !workspace.online) return false;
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
        host.queued.observedSteered(chat.id, event.request, event.text);
        chat.queue.consume(event.request, event.text);
        // A failed turn leaves no model history. Keep accepted corrections in
        // its retry copy, separate from the transcript and any newer draft.
        pending.prompt += "\n\n" + event.text;
        chat.history.record(event.text);
        view.steer(event.text);
        rememberFollowUp(pending);
        refresh();
        break;
      }
      case "toolStarted":
        view.activity.toolStarted(event, !pending.replay || pending.seen === pending.replay.through);
        if (pending.stopping) view.activity.stop();
        break;
      case "permissionResolved":
        if (pending.review?.step === event.step && pending.review.request === event.request) delete pending.review;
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
      case "interruptedAnswer": showInterruptedAnswer(view, event); break;
      case "answer": {
        const { chat, stopping } = pending;
        host.usedModel(pending.model, pending.effort);
        showReply(pending, event);
        if (stopping || event.partial) chat.queue.pause(stopping !== undefined);
        releaseTurn(pending);
        nextFollowUp(chat);
        break;
      }
      case "stopped":
        interrupt(pending, "Stopped", true, "Stopped");
        break;
      case "failed":
        interrupt(pending, event.message, true, "Failed");
        break;
    }
    if (event.kind === "answer" || event.kind === "failed" || event.kind === "stopped") host.rendered(key, pending.replay ? "replay" : "live");
    if (turns.get(key.thread) === pending) retryStop(pending, replayHost);
    if (follow) transcript.scrollTop = transcript.scrollHeight;
  }

  return {
    get current() { return selected(); },
    get all() { return [...turns.values()]; },
    get recovering() { return recovering.size > 0; },
    submit(chat, message) {
      if (chat !== workspace.active) return false;
      const sent = chat.queue.submit(message, submission => startTurn(chat, submission));
      if (!sent) refresh();
      return sent;
    },
    stopTurn, steerQueued, rememberFollowUp, refreshFollowUps, receive,
    resumeQueue() {
      if (!workspace.active || !workspace.online || selected()) return;
      nextFollowUp(workspace.active, true);
      prompt.focus();
    },
    ready(active = []) {
      for (const key of active) {
        if (recovering.get(key.thread)?.key.id !== key.id) {
          recovering.set(key.thread, { key, seen: 0, restore: true });
        }
      }
      for (const { key, restore } of recovering.values()) {
        const chat = workspace.chats.find(chat => chat.id === key.thread);
        if (restore && chat && !recoveryDrafts.has(key.thread)) recoveryDrafts.set(key.thread, chat.text);
      }
    },
    resumed(event) {
      const target = recovering.get(event.key.thread)?.key ?? turns.get(event.key.thread)?.key;
      if (target && target.id !== event.key.id) { forgetTurn(event.key); return; }
      recovering.delete(event.key.thread);
      let pending = turns.get(event.key.thread);
      if (event.restore) {
        const chat = workspace.chats.find(chat => chat.id === event.key.thread);
        const edited = chat && recoveryDrafts.has(chat.id) && chat.text !== recoveryDrafts.get(chat.id) ? chat.text : undefined;
        pending = rebuildTurn(event.restore, host.addChat);
        host.idle.observed(event.key);
        host.queued.observedInput(event.key);
        host.queued.recovered(event.key.thread);
        if (edited !== undefined) pending.chat.text = edited;
        attach(pending);
      }
      recoveryDrafts.delete(event.key.thread);
      if (!pending || pending.key.id !== event.key.id) { forgetTurn(event.key); return; }
      if (!event.resume) interrupt(pending, "Connection lost. The request may have completed.", false);
      else {
        pending.review = event.resume.approval ?? undefined;
        resumeTurn(pending, event.resume, replayHost);
      }
      return event.restore ? pending.chat : undefined;
    },
    disconnected() {
      for (const pending of turns.values()) {
        pending.followUp.disconnected();
        pending.chat.queue.pause(pending.stopping !== undefined);
        pending.view.activity.suspend();
        if (!unconfirmedQueue(pending)) pending.retryDraft ||= host.restorePrompt(pending);
      }
    },
    recovery(restored) {
      if (!restored) for (const key of interruptedTurns()) recovering.set(key.thread, { key, seen: 0, restore: true });
      for (const { key, seen } of turns.values()) recovering.set(key.thread, { key, seen, restore: false });
      return { recover: [...recovering.values()] };
    },
  };
}
