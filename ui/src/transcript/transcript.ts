// Scope: Turn article skeleton DOM construction, sent user-message header chips/controls, and elapsed turn duration formatting.
// Excludes: Live and restored turn lifecycle (turns/pending-turn.ts), activity log state (turns/activity.ts), and public turn Markdown export (conversation-copy.ts).

import { activity } from "../turns/activity";
import { openFileButton } from "../files/file-snapshot";
import type { Instructions } from "../protocol";
import { fileChip } from "../composer/attachment";
import type { Outgoing } from "../composer/follow-ups";
import { copyButton } from "../shell/clipboard";
import { turnSource } from "./conversation-copy";
import { quoteChip } from "../composer/quotes";
import { sentPrompt } from "../files/project-reference";
import { messageDraftButton } from "../composer/message-draft";
import { hasMessage } from "../chats/chat";
import { capturedChatInstructions } from "../composer/chat-instructions";

// A chat owns its transcript nodes. Switching away detaches them, so
// ongoing replies cannot overwrite the selected chat or move its scroll.
export function turn(
  input: Outgoing,
  {
    model,
    inProject,
    instructions,
    chatInstructions,
    started,
  }: {
    model: string;
    inProject: boolean;
    instructions: Instructions | null;
    chatInstructions: string | null;
    started: number;
  },
): {
  row: HTMLElement;
  answer: HTMLElement;
  finish: (text: string) => void;
  steer: (text: string) => void;
  activity: ReturnType<typeof activity>;
} {
  const row = document.createElement("article");
  const { prompt, files, quotes } = input;
  const message = userMessage(input, inProject, instructions);
  const guidance = capturedChatInstructions(chatInstructions);
  if (guidance) message.append(guidance);
  const source = turnSource(row, prompt, files, quotes, instructions?.path);
  const progress = activity(model, inProject, source, () => duration(performance.now() - started));
  const answer = document.createElement("div");
  answer.className = "answer";
  row.append(message, progress.element, answer);
  return {
    row,
    answer,
    activity: progress,
    finish: source.finish,
    steer(text) {
      source.instruction(text);
      progress.instruction(userMessage({ prompt: text, files: [], quotes: [] }, inProject));
    },
  };
}

function userMessage(
  { prompt, files, quotes }: Pick<Outgoing, "prompt" | "files" | "quotes">,
  inProject: boolean,
  instructions?: Instructions | null,
) {
  const question = document.createElement("p");
  question.className = "question";
  if (instructions) {
    const name = instructions.path.slice("/project/".length);
    const chip = document.createElement("span");
    chip.className = "file";
    chip.append(openFileButton({ name, text: instructions.text }));
    question.append(chip);
  }
  if (quotes.length) question.append(quoteChip(quotes));
  for (const file of files) {
    question.append(fileChip(file));
  }
  question.append(sentPrompt(prompt, inProject));
  const message = document.createElement("div");
  message.className = "user-message";
  const controls = document.createElement("div");
  controls.className = "question-actions";
  if (hasMessage(prompt)) controls.append(copyButton(prompt, "Copy message"));
  const draft = messageDraftButton(prompt);
  if (draft) controls.append(draft);
  message.append(question, controls);
  return message;
}

export function duration(elapsedMs: number): string {
  const seconds = Math.floor(elapsedMs / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds.toString()}s`;
  const extra = seconds % 60;
  return `${minutes.toString()}m${extra ? " " + extra.toString() + "s" : ""}`;
}
