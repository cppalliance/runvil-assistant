import { activity } from "./activity";

// A chat owns its transcript nodes. Switching away detaches them, so
// ongoing replies cannot overwrite the selected chat or move its scroll.
export function turn(prompt: string, model: string, filenames: string[]): {
  row: HTMLElement;
  answer: HTMLElement;
  status: HTMLElement;
  activity: ReturnType<typeof activity>;
} {
  const row = document.createElement("article");
  const question = document.createElement("p");
  question.className = "question";
  for (const filename of filenames) {
    const file = document.createElement("span");
    file.className = "file";
    file.textContent = filename;
    question.append(file);
  }
  question.append(prompt);
  const progress = activity(filenames);
  const status = progress.status;
  status.title = model;
  status.textContent = "Working…";
  const answer = document.createElement("div");
  answer.className = "answer";
  row.append(question, progress.element, answer);
  return { row, status, answer, activity: progress };
}

export function duration(started: number): string {
  const seconds = Math.floor((performance.now() - started) / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds.toString()}s`;
  const extra = seconds % 60;
  return `${minutes.toString()}m${extra ? " " + extra.toString() + "s" : ""}`;
}
