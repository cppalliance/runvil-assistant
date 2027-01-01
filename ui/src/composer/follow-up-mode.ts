// Scope: Window-local follow-up preference selector and current Queue/Steer affordance presentation.
// Excludes: Draft contents, action eligibility, key dispatch, queue mutation, and turn admission.
import type { ComposerActions } from "./composer-actions";
import type { SendKey } from "../protocol";

export function followUpMode(
  prompt: HTMLTextAreaElement,
  queue: HTMLButtonElement,
  sendKey: () => SendKey,
  changed: () => void,
): { current: () => "queue" | "steer"; sync: (available: ComposerActions, editing: boolean) => void } {
  let mode: "queue" | "steer" = "queue";
  let followUpChoice: HTMLSelectElement | undefined;
  let followUpLabel: HTMLLabelElement | undefined;
  let followUpReason: HTMLElement | undefined;

  function sync(available: ComposerActions, editing: boolean) {
    if (!followUpChoice) {
      const controls = prompt.closest(".composer")?.querySelector(".actions");
      if (!controls) throw new Error("Missing composer actions");
      followUpLabel = document.createElement("label");
      followUpLabel.htmlFor = "follow-up-mode";
      followUpLabel.textContent = "Follow-up";
      followUpChoice = document.createElement("select");
      followUpChoice.id = "follow-up-mode";
      for (const [value, name] of [["queue", "Queue"], ["steer", "Steer"]] as const) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = name;
        followUpChoice.append(option);
      }
      followUpChoice.onchange = () => {
        mode = followUpChoice?.value === "steer" ? "steer" : "queue";
        changed();
      };
      followUpReason = document.createElement("span");
      followUpReason.id = "follow-up-reason";
      followUpReason.setAttribute("role", "status");
      queue.setAttribute("aria-describedby", followUpReason.id);
      controls.append(followUpLabel, followUpChoice, followUpReason);
    }
    if (!followUpLabel || !followUpReason) return;
    const visible = available.running && !editing;
    if (!visible && document.activeElement === followUpChoice) prompt.focus({ preventScroll: true });
    followUpLabel.hidden = followUpChoice.hidden = !visible;
    followUpChoice.disabled = !available.writable;
    const steering = visible && mode === "steer";
    if (steering) {
      queue.hidden = false;
      queue.disabled = !!available.draftSteerReason;
    }
    const label = editing ? "Save queued message" : steering ? "Steer" : "Queue";
    const gesture = sendKey() === "enter" ? "Enter or Ctrl+Enter" : "Ctrl+Enter";
    const alternate = mode === "queue" ? "Steer" : "Queue";
    queue.setAttribute("aria-label", label);
    queue.title = steering && available.draftSteerReason ? available.draftSteerReason : `${label} (${gesture})`;
    queue.setAttribute("aria-keyshortcuts", sendKey() === "enter" ? "Enter Control+Enter" : "Control+Enter");
    followUpChoice.title = `${alternate} once: Cmd/Ctrl+Shift+Enter. Applies to this window.`;
    followUpReason.textContent = steering && available.draftSteerReason ? available.draftSteerReason : "";
    followUpReason.hidden = !followUpReason.textContent;
  }
  return { current: () => mode, sync };
}
