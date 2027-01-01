// Scope: Live turn submission, replay cursor catch-up, approval decision dispatch, Stop retry state, and reconnect recovery.
// Excludes: Pending turn row construction and final reply Markdown (pending-turn.ts), sessionStorage persistence (turn-recovery.ts), and composer draft queues (composer/).

import type { Chat, Workspace } from "../chats/chat";
import { draftSteerReason, type ComposerBlock } from "../composer/composer-actions";
import { buildTurnInput, sendTurn } from "../composer/follow-up-sync";
import { samePlugins, type Outgoing, type QueuedMessage, type StartResult, type Submission } from "../composer/follow-ups";
import { confirmsSubmittedInput, type idleDrafts } from "../composer/idle-drafts";
import type { QueuedDrafts } from "../composer/queued-drafts";
import { reportedUsage, type Usage } from "../models/context";
import { streamingMarkdown } from "../transcript/markdown";
import {
  MAX_RECOVERED_CHATS,
  type Command,
  type Draft,
  type Hello,
  type Recovery,
  type Resume,
  type ServerEvent,
  type TurnEvent,
  type TurnKey,
  type TurnNotification,
} from "../protocol";
import { finishInterruptedAnswer, showInterruptedAnswer } from "./interrupted-answer";
import { displayTurn, rebuildTurn, showReply, type Pending } from "./pending-turn";
import { forgetStop, forgetTurn, interruptedTurns, rememberStop, rememberTurn } from "./turn-recovery";
import { streamingAnswer } from "./streaming-answer";

type Resumed = Extract<ServerEvent, { kind: "resumed" }>;
type Incoming = TurnNotification | Extract<ServerEvent, { kind: "steerRejected" }>;
type ReviewEvent = Extract<TurnEvent, { kind: "permission" | "permissionResolved" | "approvalsForTurn" }>;

type Host = {
  composerBlock: () => ComposerBlock | undefined;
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
  // True means one socket write, still awaiting admission. False keeps the draft
  // unsent; failed writes may pause older queued rows. Never retry automatically.
  steerDraft: (message: Outgoing) => boolean;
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
  const previews = new WeakMap<Pending, ReturnType<typeof streamingAnswer>>();
  const recovering = new Map<string, Recovery>();
  const recoveryDrafts = new Map<string, string>();
  const selected = () => workspace.active && turns.get(workspace.active.id);

  function canDecide(pending: Pending): boolean {
    return (
      turns.get(pending.key.thread) === pending &&
      pending.chat === workspace.active &&
      !pending.stopping &&
      workspace.online
    );
  }

  // Keep the exact pending review and its dispatch guard together. Socket send
  // success leaves both the request and turn permission open until confirmed.
  function turnReview(pending: Pending, event: ReviewEvent): void {
    const { view, replay } = pending;
    switch (event.kind) {
      case "permission": {
        const current =
          !event.automatic &&
          (!replay || (replay.approval?.step === event.step && replay.approval.request === event.request));
        if (current) pending.review = { step: event.step, request: event.request };
        view.activity.permission(
          event,
          !current
            ? undefined
            : decision => {
                if (
                  !canDecide(pending) ||
                  pending.review?.step !== event.step ||
                  pending.review.request !== event.request
                ) {
                  return false;
                }
                const ok = transmit({
                  kind: "decide",
                  key: pending.key,
                  step: event.step,
                  request: event.request,
                  decision,
                });
                if (ok) {
                  refresh();
                  prompt.focus();
                }
                return ok;
              },
        );
        break;
      }
      case "permissionResolved":
        if (pending.review?.step === event.step && pending.review.request === event.request) {
          delete pending.review;
        }
        view.activity.permissionResolved(event, !replay || pending.seen === replay.through);
        break;
      case "approvalsForTurn":
        view.activity.approvalsForTurn(event, !replay);
        break;
    }
    if (pending.stopping) view.activity.stop();
    refresh();
  }

  // Only a still-pending exact turn can spend its own remaining Stop retry.
  function retryStop(pending: Pending): void {
    if (!pending.replay || pending.seen !== pending.replay.through) return;
    if (pending.stopping !== "replay" && pending.stopping !== "restored") return;
    if (!forgetStop(pending.key) && pending.stopping === "restored") {
      delete pending.stopping;
      pending.view.activity.resume(pending.replay, true);
      refresh();
      return;
    }
    pending.stopping = "retried";
    transmit({ kind: "stop", key: pending.key });
  }

  function resumeTurn(pending: Pending, resume: Resume): void {
    const { chat, view } = pending;
    const follow = chat === workspace.active && host.shouldFollow();
    chat.queue.reconcileSteering(resume.steering);
    rememberFollowUp(pending);
    host.retractRetryDraft(pending);
    // Replayed previews replace only this turn's provisional answer. Preserve
    // completed activity nodes and their disclosure state across reconnection.
    previews.get(pending)?.reset();
    view.answer.replaceChildren();
    pending.replay = resume;
    view.activity.resume(resume, pending.seen === resume.through);
    if (pending.stopping && pending.stopping !== "retried") {
      if (pending.stopping === "requested") pending.stopping = "replay";
      view.activity.stop();
      retryStop(pending);
    } else {
      delete pending.stopping;
    }
    if (follow) transcript.scrollTop = transcript.scrollHeight;
  }

  // A queued turn may start in another chat. A failed socket write leaves its
  // receipt, pending-turn marker and display untouched; sending waits for admission.
  function startTurn(chat: Chat, submission: Submission): StartResult {
    if (turns.has(chat.id) || turns.size >= MAX_RECOVERED_CHATS || !workspace.online) {
      return "unavailable";
    }
    const model = host.modelFor(chat);
    if (!model) return "unavailable";
    const { message, fromQueue, remaining } = submission;
    const id = fromQueue ? message.id : host.idle.submission(chat);
    const input = buildTurnInput(chat, submission, id, model);
    const result = sendTurn(input, submission, transmit);
    if (result !== "sent") return result;
    if (fromQueue) host.queued.submitted(chat.id, message);
    else host.idle.sent({ thread: chat.id, id });
    rememberTurn(input);
    attach(displayTurn(chat, message, input, remaining));
    return "sent";
  }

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
    trySteerQueued(message);
    refresh();
  }

  function trySteerQueued(message: QueuedMessage): boolean {
    const pending = selected();
    if (!pending || !workspace.active || pending.chat !== workspace.active || pending.stopping || !workspace.online) {
      return false;
    }
    if (!samePlugins(message.plugins, pending.plugins)) return false;
    const { key } = pending;
    return workspace.active.queue.steer(message, (request, text) => {
      if (!transmit({ kind: "steer", key, request, text })) return false;
      host.queued.submitted(key.thread, message);
      return true;
    });
  }

  function nextFollowUp(chat: Chat, resume = false) {
    if (!chat.queue.messages.length) return;
    chat.queue.advance(chat.text, resume, submission => startTurn(chat, submission));
    refresh();
  }

  function attach(current: Pending) {
    turns.set(current.key.thread, current);
    const display = streamingMarkdown(current.view.answer);
    previews.set(current, streamingAnswer(display, source => {
      const follow = current.chat === workspace.active && host.shouldFollow();
      display.render(source);
      if (follow) transcript.scrollTop = transcript.scrollHeight;
    }));
    if (current.chat !== workspace.active) return;
    transcript.hidden = false;
    host.messages.append(current.view.row);
  }

  function releaseTurn(pending: Pending) {
    previews.get(pending)?.reset();
    pending.chat.queue.endTurn();
    turns.delete(pending.key.thread);
    forgetTurn(pending.key);
    refresh();
  }

  function interrupt(pending: Pending, label: string, restore = true, outcome: Chat["lastOutcome"] = "Interrupted") {
    const { view, chat } = pending;
    previews.get(pending)?.flush();
    chat.lastOutcome = outcome;
    chat.queue.pause(pending.stopping !== undefined || label === "Stopped");
    view.activity.end(label);
    if (!finishInterruptedAnswer(view, label)) view.finish(label);
    if (restore && !unconfirmedQueue(pending)) host.restorePrompt(pending);
    releaseTurn(pending);
  }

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
      case "permissionResolved":
      case "approvalsForTurn":
        turnReview(pending, event);
        break;
      case "steered": {
        const { chat } = pending;
        host.queued.observedSteered(chat.id, event.request, event.text);
        chat.queue.consume(event.request, event.text);
        // Failed turns omit unconfirmed history; keep accepted corrections in
        // this turn's retry copy, separate from the transcript and newer drafts.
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
        previews.get(pending)?.reset();
        view.answer.replaceChildren();
        view.activity.update(event.text);
        pending.usage = reportedUsage(pending.model, event);
        if (pending.chat === workspace.active) host.showContext(pending.usage);
        break;
      case "preview":
        previews.get(pending)?.append(event.text);
        break;
      case "interruptedAnswer":
        previews.get(pending)?.reset();
        showInterruptedAnswer(view, event);
        break;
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
    if (event.kind === "answer" || event.kind === "failed" || event.kind === "stopped") {
      host.rendered(key, pending.replay ? "replay" : "live");
    }
    if (turns.get(key.thread) === pending) retryStop(pending);
    if (follow) transcript.scrollTop = transcript.scrollHeight;
  }

  return {
    get current() {
      return selected();
    },
    get all() {
      return [...turns.values()];
    },
    get recovering() {
      return recovering.size > 0;
    },
    submit(chat, message) {
      if (chat !== workspace.active) return false;
      const sent = chat.queue.submit(message, submission => startTurn(chat, submission));
      if (!sent) refresh();
      return sent;
    },
    stopTurn,
    steerQueued,
    steerDraft(message) {
      const chat = workspace.active;
      if (!chat || draftSteerReason(workspace, selected(), host.composerBlock(), message)) return false;
      const row = chat.queue.add(message);
      if (!row) return false;
      const sent = trySteerQueued(row);
      // No write means no admission can refer to this new row. Retain any pause
      // caused by the failed write on older rows, and leave the composer intact.
      if (!sent) chat.queue.remove(row);
      refreshFollowUps();
      return sent;
    },
    rememberFollowUp,
    refreshFollowUps,
    receive,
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
        if (restore && chat && !recoveryDrafts.has(key.thread)) {
          recoveryDrafts.set(key.thread, chat.text);
        }
      }
    },
    resumed(event) {
      const target = recovering.get(event.key.thread)?.key ?? turns.get(event.key.thread)?.key;
      if (target && target.id !== event.key.id) {
        forgetTurn(event.key);
        return;
      }
      recovering.delete(event.key.thread);
      let pending = turns.get(event.key.thread);
      if (event.restore) {
        const chat = workspace.chats.find(chat => chat.id === event.key.thread);
        const edited =
          chat && recoveryDrafts.has(chat.id) && chat.text !== recoveryDrafts.get(chat.id)
            ? chat.text
            : undefined;
        pending = rebuildTurn(event.restore, host.addChat);
        host.idle.observed(event.key);
        host.queued.observedInput(event.key);
        host.queued.recovered(event.key.thread);
        if (edited !== undefined) pending.chat.text = edited;
        attach(pending);
      }
      recoveryDrafts.delete(event.key.thread);
      if (!pending || pending.key.id !== event.key.id) {
        forgetTurn(event.key);
        return;
      }
      if (!event.resume) {
        interrupt(pending, "Connection lost. The request may have completed.", false);
      } else {
        pending.review = event.resume.approval ?? undefined;
        resumeTurn(pending, event.resume);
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
      if (!restored) {
        for (const key of interruptedTurns()) {
          recovering.set(key.thread, { key, seen: 0, restore: true });
        }
      }
      for (const { key, seen } of turns.values()) {
        recovering.set(key.thread, { key, seen, restore: false });
      }
      return { recover: [...recovering.values()] };
    },
  };
}
