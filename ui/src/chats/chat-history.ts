// Scope: Cold conversation history hydration, frame deduplication, and initial chat model-choice restoration.
// Excludes: Live or replayed active turn execution (turns/turn-controller.ts) and persistent draft storage (draft-storage.ts).
import { restoredFile } from "../composer/attachment";
import type { Chat, Workspace } from "./chat";
import { displayTurn, showReply } from "../turns/pending-turn";
import type { Draft, HistoricalTurn, TurnKey } from "../protocol";
import { selectedChat } from "../turns/turn-recovery";
import { samePlugins } from "../composer/follow-ups";
import { finishInterruptedAnswer, showInterruptedAnswer } from "../turns/interrupted-answer";

type ModelChoice = Pick<Chat, "model" | "effort" | "maxTokens" | "maxToolCalls" | "plugins">;

// Cold history is display only. It must never enter the active-turn controller,
// restore a queue, expose a decision callback, or resubmit an old attachment.
export function chatHistory(
  workspace: Workspace,
  add: (draft: Draft) => Chat,
  select: (chat: Chat) => void,
  observed: (key: TurnKey) => void,
  steered: (thread: string, request: string, text: string) => void,
): {
  readonly complete: boolean;
  readonly error: string | undefined;
  append: (turn: HistoricalTurn) => void;
  finish: () => void;
  fail: (message: string) => void;
} {
  let complete = false;
  let error: string | undefined;
  const shown = new Set<string>();
  const choices = new Map<string, ModelChoice>();
  const latestHistoryRows = new WeakMap<Chat, HTMLElement>();
  return {
    get complete() { return complete; },
    get error() { return error; },
    fail(message) { error = message; },
    append({ input, events, elapsedMs }) {
      const identity = JSON.stringify([input.thread, input.id]);
      if (shown.has(identity)) return;
      const existing = workspace.chats.find(chat => chat.id === input.thread);
      const chat = existing ?? add({
        id: input.thread,
        project: input.project,
        text: input.prompt,
        chatInstructions: null,
        model: input.model,
        effort: input.effort,
        maxTokens: input.maxTokens,
        maxToolCalls: input.maxToolCalls,
        plugins: input.plugins,
        title: null,
        pinned: false,
      });
      if (!existing) chat.text = "";
      // History arrives oldest first. Once a live turn appends its own row,
      // later history frames may render but cannot replace that turn's outcome.
      const ownsOutcome = !chat.hasTurns || (latestHistoryRows.has(chat)
        && chat.body.lastElementChild === latestHistoryRows.get(chat));
      const priorOutcome = chat.lastOutcome;
      const previous = choices.get(chat.id);
      const unchanged = !existing || (
        previous?.model === chat.model
        && previous.effort === chat.effort
        && previous.maxTokens === chat.maxTokens
        && previous.maxToolCalls === chat.maxToolCalls
        && samePlugins(previous.plugins, chat.plugins)
      );
      const choice: ModelChoice = unchanged
        ? {
          model: input.model,
          effort: input.effort,
          maxTokens: input.maxTokens,
          maxToolCalls: input.maxToolCalls,
          plugins: input.plugins,
        }
        : {
          model: chat.model,
          effort: chat.effort,
          maxTokens: chat.maxTokens,
          maxToolCalls: chat.maxToolCalls,
          plugins: chat.plugins,
        };
      if (unchanged) choices.set(chat.id, choice);
      else choices.delete(chat.id);
      const message = {
        prompt: input.prompt,
        quotes: input.quotes,
        files: input.files.map(restoredFile),
        plugins: input.plugins,
      };
      const pending = displayTurn(chat, message, input, { text: "", queue: [] }, {
        input, followUp: "", queue: [], steering: null, elapsedMs,
      });
      const { view } = pending;
      for (const event of events) {
        switch (event.kind) {
          case "permission":
            view.activity.permission(event, undefined);
            break;
          case "permissionResolved":
            view.activity.permissionResolved(event, false);
            break;
          case "approvalsForTurn":
            view.activity.approvalsForTurn(event, false);
            break;
          case "toolStarted":
            view.activity.toolStarted(event, false);
            break;
          case "toolProgress":
            view.activity.toolProgress(event, false);
            break;
          case "started":
            view.activity.started(event.step, false);
            break;
          case "output":
            view.activity.output(event);
            break;
          case "blocked":
            view.activity.blocked(event.reason);
            break;
          case "update":
            view.answer.replaceChildren();
            view.activity.update(event.text);
            break;
          case "preview":
            break;
          case "interruptedAnswer":
            showInterruptedAnswer(view, event);
            break;
          case "steered":
            steered(input.thread, event.request, event.text);
            chat.history.record(event.text);
            view.steer(event.text);
            break;
          case "answer":
            showReply(pending, event);
            break;
          case "failed":
          case "stopped": {
            if (ownsOutcome) chat.lastOutcome = event.kind === "failed" ? "Failed" : "Stopped";
            const label = event.kind === "failed" ? event.message : "Stopped";
            view.activity.end(label);
            if (!finishInterruptedAnswer(view, label)) view.finish(label);
            break;
          }
        }
      }
      if (ownsOutcome) latestHistoryRows.set(chat, view.row);
      else chat.lastOutcome = priorOutcome;
      Object.assign(chat, choice);
      shown.add(identity);
      observed({ thread: input.thread, id: input.id });
    },
    finish() {
      complete = true;
      error = undefined;
      // Preserve a selected draft or edits made during connection recovery.
      if (workspace.active) return;
      const chat = workspace.chats.find(chat => chat.id === selectedChat());
      if (chat) select(chat);
    },
  };
}
