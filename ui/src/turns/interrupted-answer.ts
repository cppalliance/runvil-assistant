// Scope: Literal plain-text retention, truncation notices, and copy actions for interrupted-answer fragments.
// Excludes: Authoritative completed or partial Reply Markdown (pending-turn.ts) and turn failure orchestration (turn-controller.ts).

import type { TurnEvent } from "../protocol";
import { answerActions } from "../shell/clipboard";
import { turnMarkdown } from "../transcript/conversation-copy";
import type { turn } from "../transcript/transcript";

type View = ReturnType<typeof turn>;
type Interrupted = Extract<TurnEvent, { kind: "interruptedAnswer" }>;
const retained = new WeakMap<View, { event: Interrupted; notice: HTMLElement; controls?: HTMLElement }>();

// This retained public preview is display history, never an authoritative Reply.
// Keep its plain text, including unfinished Markdown, just as it streamed.
export function showInterruptedAnswer(view: View, event: Interrupted): void {
  const previous = retained.get(view);
  previous?.notice.remove();
  previous?.controls?.remove();
  view.answer.classList.remove("formatted");
  view.answer.textContent = event.text;
  const notice = document.createElement("p");
  notice.setAttribute("role", "note");
  notice.textContent =
    "Incomplete response. Saved for reference." +
    (event.truncated ? " Only the first part was retained." : "");
  view.row.append(notice);
  retained.set(view, { event, notice });
}

export function finishInterruptedAnswer(view: View, message: string): boolean {
  const saved = retained.get(view);
  if (!saved) return false;
  // Rejoining clears provisional text even when this durable fragment was
  // already acknowledged and only the terminal event needs replaying.
  view.answer.textContent = saved.event.text;
  view.finish(saved.event.text + "\n\n" + saved.notice.textContent + "\n\n" + message);
  saved.controls?.remove();
  saved.controls = answerActions(saved.event.text, turnMarkdown(view.row));
  view.row.append(saved.controls);
  return true;
}
