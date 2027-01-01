// Scope: Composer surface layout and presentation of Send, Queue, and disabled-action explanations.
// Excludes: Submission, queue mutation, attachment reading, and capability policy.
import { element } from "../shell/element";
import type { ComposerActions } from "./composer-actions";
import type { SendKey } from "../protocol";

export function composerPresentation(prompt: HTMLTextAreaElement, sendKey: () => SendKey): (available: ComposerActions) => void {
  const host = prompt.closest<HTMLElement>(".composer");
  const entry = prompt.closest<HTMLElement>(".composer-entry");
  if (!host || !entry) throw new Error("Missing composer surface");
  const send = element("send", HTMLButtonElement);
  const queue = element("queue", HTMLButtonElement);
  const wrapper = element("send-description", HTMLElement);
  const reason = element("send-reason", HTMLElement);
  const notice = element("effort-notice", HTMLElement);
  const attach = element("attach", HTMLButtonElement);
  const trailing = element("composer-submit", HTMLElement);
  const view = element("view", HTMLElement);
  const measure = document.createElement("textarea");
  measure.className = "composer-measure";
  measure.tabIndex = -1;
  measure.setAttribute("aria-hidden", "true");
  measure.readOnly = true;
  entry.append(measure);
  const layout = () => {
    const style = getComputedStyle(entry);
    const available = entry.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      - attach.getBoundingClientRect().width - trailing.getBoundingClientRect().width - 2 * parseFloat(style.columnGap);
    const width = String(Math.max(1, available)) + "px";
    if (measure.style.width !== width) measure.style.width = width;
    measure.value = prompt.value || prompt.placeholder;
    const contextual = ["selected", "quotes", "follow-ups", "mcp-selected", "project-instructions", "approval-mode"]
      .some(id => { const node = document.getElementById(id); return node && !node.hidden && !!node.textContent.trim(); });
    const multiline = contextual || view.classList.contains("expanded") || prompt.value.includes("\n")
      || measure.getBoundingClientRect().height > parseFloat(getComputedStyle(prompt).lineHeight) + 2;
    const mode = multiline ? "multiline" : "single";
    if (host.dataset.layout !== mode) host.dataset.layout = mode;
  };
  prompt.addEventListener("input", layout);
  const size = new ResizeObserver(layout);
  size.observe(entry);
  const content = new MutationObserver(layout);
  content.observe(host, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  content.observe(view, { attributes: true, attributeFilter: ["class"] });
  return ({ running, escapeStops: shortcut, problem, sendReason, send: sendAction, queue: queueAction }) => {
    const focused = document.activeElement;
    const within = wrapper.contains(focused);
    const action = running ? "Stop" : "Send";
    const gesture = sendKey() === "ctrlEnter" ? "Ctrl+Enter" : "Enter";
    const disabled = sendAction === "hidden" || sendAction === "disabled";
    reason.textContent = sendReason;
    wrapper.hidden = sendAction === "hidden";
    wrapper.tabIndex = disabled ? 0 : -1;
    wrapper.setAttribute("aria-label", disabled ? `${action} unavailable` : `${action} controls`);
    wrapper.dataset.unavailable = String(disabled);
    send.title = sendReason || (shortcut ? "Stop (Esc)" : running ? action : `Send (${gesture})`);
    send.setAttribute("aria-label", action);
    if (shortcut) send.setAttribute("aria-keyshortcuts", "Escape");
    else if (!running) send.setAttribute("aria-keyshortcuts", gesture === "Enter" ? "Enter" : "Control+Enter");
    else send.removeAttribute("aria-keyshortcuts");
    send.classList.toggle("stop", running);
    send.hidden = sendAction === "hidden";
    send.disabled = disabled;
    if (within && wrapper.hidden) prompt.focus({ preventScroll: true });
    else if (focused === send && disabled) wrapper.focus({ preventScroll: true });
    queue.hidden = queueAction === "hidden";
    queue.disabled = queueAction === "disabled";
    if (notice.textContent !== problem) { notice.textContent = problem; notice.hidden = !problem; }
    layout();
  };
}
