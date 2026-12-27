import { activity } from "./activity";
import { fileChip } from "./attachment";
import type { Picked } from "./attachment";
import { copyButton } from "./clipboard";
import { quoteChip } from "./quotes";

// A chat owns its transcript nodes. Switching away detaches them, so
// ongoing replies cannot overwrite the selected chat or move its scroll.
export function turn(prompt: string, model: string, files: Picked[], quotes: string[]): {
  row: HTMLElement;
  answer: HTMLElement;
  status: HTMLElement;
  activity: ReturnType<typeof activity>;
} {
  const row = document.createElement("article");
  const question = document.createElement("p");
  question.className = "question";
  const filenames: string[] = [];
  if (quotes.length) question.append(quoteChip(quotes));
  for (const { name, payload } of files) {
    if (payload.kind === "text") filenames.push(name);
    question.append(fileChip(name, payload));
  }
  question.append(prompt);
  const message = document.createElement("div");
  message.className = "user-message";
  const controls = document.createElement("div");
  controls.className = "question-actions";
  controls.append(copyButton(prompt, "Copy message"));
  message.append(question, controls);
  const progress = activity(filenames);
  const status = progress.status;
  status.title = model;
  status.textContent = "Thinking";
  const answer = document.createElement("div");
  answer.className = "answer";
  row.append(message, progress.element, answer);
  return { row, status, answer, activity: progress };
}

export function duration(started: number): string {
  const seconds = Math.floor((performance.now() - started) / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds.toString()}s`;
  const extra = seconds % 60;
  return `${minutes.toString()}m${extra ? " " + extra.toString() + "s" : ""}`;
}
