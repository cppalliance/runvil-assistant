// Scope: Transcript "Use text in new chat" action buttons and delegated click/Enter draft handoff.
// Excludes: New-chat creation and draft population (chats/duplicate-draft.ts) and transcript turn rendering (transcript/transcript.ts).
import { hasMessage } from "../chats/chat";

const prompts = new WeakMap<HTMLButtonElement, string>();

// Bind the original input, not rendered references or copied transcript Markdown.
export function messageDraftButton(prompt: string): HTMLButtonElement | undefined {
  if (!hasMessage(prompt)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon message-draft";
  button.title = "Use text in new chat";
  button.setAttribute("aria-label", button.title);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M7 3H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V9M8 8l6-6M9 2h5v5");
  svg.append(path);
  button.append(svg);
  prompts.set(button, prompt);
  return button;
}

export function messageDrafts(transcript: HTMLElement, openDraft: (text: string) => void): void {
  let handoffEnter = false;

  function source(target: EventTarget | null) {
    const button = target instanceof Element ? target.closest("button") : null;
    if (!(button instanceof HTMLButtonElement) || button.disabled || !button.isConnected
      || !transcript.contains(button) || !button.checkVisibility()) return;
    return prompts.get(button);
  }

  transcript.addEventListener("click", event => {
    if (event.defaultPrevented) return;
    const text = source(event.target);
    if (text !== undefined) openDraft(text);
  });
  transcript.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.defaultPrevented) return;
    const text = source(event.target);
    if (text === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    handoffEnter = true;
    openDraft(text);
  });
  // Selection moves focus to the new composer before this physical key is released.
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
}
