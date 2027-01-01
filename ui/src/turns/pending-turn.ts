// Scope: Pending turn record construction, restored turn hydration, and authoritative Reply rendering with incomplete-reply guidance.
// Excludes: Live event routing and Stop retries (turn-controller.ts), retained interrupted-answer previews (interrupted-answer.ts), and turn skeleton DOM (transcript/transcript.ts).

import { labelMessage, type Chat } from "../chats/chat";
import { restoredFile } from "../composer/attachment";
import { FollowUpSync } from "../composer/follow-up-sync";
import type { Outgoing } from "../composer/follow-ups";
import { reportedUsage, type Usage } from "../models/context";
import type {
  ApprovalKey,
  Draft,
  PendingMessages,
  Reply,
  RestoredTurn,
  Resume,
  TurnInput,
  TurnKey,
} from "../protocol";
import { answerActions } from "../shell/clipboard";
import { answerLinksButton } from "../transcript/answer-links";
import { answerSectionsButton } from "../transcript/answer-sections";
import { turnMarkdown } from "../transcript/conversation-copy";
import { renderMarkdown } from "../transcript/markdown";
import { duration, turn } from "../transcript/transcript";
import { interruptedStop } from "./turn-recovery";

export type Pending = Outgoing & {
  // An interrupted turn leaves the chat's last committed measurement intact.
  usage: Usage | undefined;
  model: string;
  effort: string | null;
  key: TurnKey;
  chat: Chat;
  view: ReturnType<typeof turn>;
  retryDraft?: boolean;
  followUp: FollowUpSync;
  stopping?: "requested" | "replay" | "restored" | "retried";
  seen: number;
  replay?: Resume;
  review?: ApprovalKey;
};

// Both a fresh submission and a reload create one row. Neither rendering
// path should move focus, change the current chat or submit another request.
export function displayTurn(
  chat: Chat,
  message: Outgoing,
  input: TurnInput,
  remaining: PendingMessages,
  recovery?: RestoredTurn,
): Pending {
  const { thread, id, model, instructions, chatInstructions } = input;
  const key = { thread, id };
  const started = performance.now() - (recovery?.elapsedMs ?? 0);
  chat.history.record(message.prompt);
  chat.model = model;
  const view = turn(message, {
    model,
    inProject: chat.project !== null,
    instructions,
    chatInstructions,
    started,
  });
  const pending: Pending = {
    ...message,
    key,
    chat,
    model,
    usage: chat.usage,
    effort: chat.effort,
    view,
    seen: 0,
    followUp: new FollowUpSync(key, remaining),
  };
  if (recovery && interruptedStop(key)) pending.stopping = "restored";
  labelMessage(chat, message);
  chat.hasTurns = true;
  chat.body.append(view.row);
  return pending;
}

export function rebuildTurn(recovery: RestoredTurn, addChat: (draft: Draft) => Chat): Pending {
  const { input, followUp, queue, steering } = recovery;
  const { thread, prompt, quotes, model, effort, maxTokens, maxToolCalls, project } = input;
  const chat = addChat({
    id: thread,
    text: prompt,
    model,
    effort,
    maxTokens,
    maxToolCalls,
    project,
    chatInstructions: null,
    plugins: input.plugins,
    pinned: false,
    title: null,
  });
  chat.text = followUp;
  chat.effort = effort;
  chat.maxTokens = maxTokens;
  chat.maxToolCalls = maxToolCalls;
  chat.queue.restore(queue, steering);
  const message = {
    prompt,
    quotes,
    files: input.files.map(restoredFile),
    plugins: input.plugins,
  };
  return displayTurn(chat, message, input, { text: followUp, queue }, recovery);
}

export function showReply(pending: Pending, event: Reply): void {
  const { chat, view } = pending;
  chat.lastOutcome = event.partial ? "Incomplete" : "Completed";
  chat.usage = reportedUsage(pending.model, event);
  renderMarkdown(view.answer, event.text, { links: true, codeViews: !event.partial, codeSaves: !event.partial });
  view.finish(event.text);
  const controls = answerActions(event.text, turnMarkdown(view.row), { completed: !event.partial });
  const links = answerLinksButton(view.answer);
  if (links) controls.append(links);
  const sections = answerSectionsButton(view.answer);
  if (sections) controls.append(sections);
  view.row.append(controls);
  view.activity.end(
    "Worked for " + duration(event.elapsedMs) + (event.partial ? " · Incomplete" : ""),
    event.partial ? incompleteGuidance(event.incompleteReason) : undefined,
  );
}

function incompleteGuidance(reason: Reply["incompleteReason"]): string {
  switch (reason) {
    case "tokenLimit":
      return "The provider reported a token limit. This reply is included in follow-ups; you can ask for a smaller continuation.";
    case "contentFilter":
      return "The provider reported that content filtering interrupted this reply. This reply is included in follow-ups; review or revise your request before sending another message.";
    case null:
      return "This reply ended early. No specific reason is available. It is included in follow-ups; review it before sending another message.";
  }
}
