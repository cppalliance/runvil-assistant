import type { ComposerActions } from "./composer-actions";
import { element } from "../shell/element";
import type { SendKey } from "../protocol";

// Render the shared Send/Queue policy without dispatching either action.
export function composerControls(
  send: HTMLButtonElement, queue: HTMLButtonElement, sendKey: () => SendKey,
): (available: ComposerActions) => void {
  const notice = element("effort-notice", HTMLElement);
  return ({ running, escapeStops: shortcut, problem, send: sendAction, queue: queueAction }) => {
    const action = running ? "Stop" : "Send";
    const gesture = sendKey() === "ctrlEnter" ? "Ctrl+Enter" : "Enter";
    send.title = shortcut ? "Stop (Esc)" : running ? action : `Send (${gesture})`;
    send.setAttribute("aria-label", action);
    if (shortcut) send.setAttribute("aria-keyshortcuts", "Escape");
    else if (!running) send.setAttribute("aria-keyshortcuts", gesture === "Enter" ? "Enter" : "Control+Enter");
    else send.removeAttribute("aria-keyshortcuts");
    send.classList.toggle("stop", running);
    send.hidden = sendAction === "hidden";
    send.disabled = sendAction === "hidden" || sendAction === "disabled";
    queue.hidden = queueAction === "hidden";
    queue.disabled = queueAction === "disabled";
    if (notice.textContent !== problem) {
      notice.textContent = problem;
      notice.hidden = !problem;
    }
  };
}
