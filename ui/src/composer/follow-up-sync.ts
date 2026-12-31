// Scope: Outgoing TurnInput assembly, ask/askQueued command dispatch, and per-turn FollowUpSync snapshot diffing.
// Excludes: Local FollowUps queue mutations (follow-ups.ts) and turn lifecycle orchestration (turns/turn-controller.ts).
import type { Chat } from "../chats/chat";
import { samePlugins, type StartResult, type Submission } from "./follow-ups";
import { MAX_COMMAND, type Command, type PendingMessages, type TurnInput, type TurnKey } from "../protocol";

type Send = (command: Command) => boolean;

export function buildTurnInput(chat: Chat, submission: Submission, id: string, model: string): TurnInput {
  const { message, fromQueue } = submission;
  return {
    thread: chat.id,
    project: chat.project,
    id,
    model,
    effort: chat.effort,
    maxTokens: chat.maxTokens,
    maxToolCalls: chat.maxToolCalls,
    chatInstructions: chat.chatInstructions ?? null,
    mcp: fromQueue ? null : chat.mcp ?? null,
    instructions: fromQueue ? null : chat.instructions ?? null,
    prompt: message.prompt,
    quotes: message.quotes,
    files: message.files.map(file => file.payload),
    plugins: message.plugins ? [...message.plugins] : null,
  };
}

// Only input goes to the model. A new document can recover the rest as
// soon as Rust admits the turn, even if no subsequent save reaches it.
export function sendTurn(input: TurnInput, submission: Submission, transmit: Send): StartResult {
  const { fromQueue, remaining } = submission;
  const command: Command = fromQueue || remaining.queue.length
    ? { kind: "askQueued", input, remaining }
    : { kind: "ask", ...input };
  // Only attachments plus heavily escaped text can exceed Rust's MAX_COMMAND.
  if (command.kind === "askQueued" && input.files.length
    && new TextEncoder().encode(JSON.stringify(command)).length > MAX_COMMAND) return "tooLarge";
  return transmit(command) ? "sent" : "unavailable";
}

// One cache for one turn. A socket write can be lost, so reconnect always
// reasserts the full snapshot, including empty text or an empty queue.
export class FollowUpSync {
  private readonly key: TurnKey;
  private previous: PendingMessages | undefined;

  constructor(key: TurnKey, initial: PendingMessages) {
    this.key = { thread: key.thread, id: key.id };
    this.previous = initial;
  }

  disconnected(): void {
    this.previous = undefined;
  }

  remember(current: PendingMessages, transmit: Send, retryDraft = false): void {
    const text = retryDraft ? "" : current.text;
    const { queue } = current;
    const previous = this.previous?.queue;
    const changed = queue.length !== previous?.length
      || queue.some((row, i) => row.id !== previous[i]?.id || row.text !== previous[i].text
        || !samePlugins(row.plugins, previous[i].plugins));
    if (!changed && text === this.previous?.text) return;
    if (transmit({ kind: "rememberFollowUp", key: this.key, text, queue: changed ? queue : null })) {
      this.previous = { text, queue };
    }
  }
}
