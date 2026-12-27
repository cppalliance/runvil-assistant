import { activityHistory, toolBlock, type Output } from "./activity-history";
import { activityIndicator } from "./activity-indicator";
import type { TurnSource } from "./conversation-copy";
import { menuNavigation } from "./menus";
import type { Decision } from "./protocol";
import { describeTool, type ToolDescription } from "./tool-description";
import type { Review } from "./tool-summary";

type Decide = (decision: Decision) => boolean;

function action(label: string, respond: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.onclick = respond;
  return button;
}

function approvalButton(event: Review, respond: (decision: Decision) => void) {
  const allow = action("Allow once", () => { respond("once"); });
  allow.className = "allow";
  if (event.kind !== "review" && (event.kind !== "read" || event.project === null)) return allow;

  const split = document.createElement("div");
  split.className = "command-approval";
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.role = "menu";
  menu.popover = "auto";
  const options = document.createElement("button");
  options.type = "button";
  options.ariaLabel = options.title = menu.ariaLabel = "Approval options";
  options.ariaHasPopup = "menu";
  options.popoverTargetElement = menu;

  function choice(label: string, decision: Decision) {
    const button = action(label, () => {
      if (!menu.matches(":popover-open")) return;
      menu.hidePopover();
      respond(decision);
    });
    button.role = "menuitem";
    return button;
  }
  const once = choice("Allow once", "once");
  once.autofocus = true;
  const grant = event.kind === "review"
    ? choice("Allow commands for this turn", "commandsThisTurn")
    : choice("Allow reads of this file for this turn", "readFileThisTurn");
  const hint = document.createElement("small");
  grant.ariaLabel = grant.textContent;
  grant.ariaDescription = hint.textContent = event.kind === "review"
    ? "All later Shell commands can read and modify temporary copies "
      + "and send results to the model without asking again. They cannot access folders on your computer."
    : "Later reads can send any range or the whole file to the model without asking again.";
  grant.append(hint);
  menu.append(once, grant);
  menuNavigation(menu, [once, grant]);
  split.append(allow, options, menu);
  return split;
}

export function activity(model: string, filenames: string[], source: TurnSource, elapsed: () => string): {
  element: HTMLElement;
  readonly approval: HTMLElement | undefined;
  stop: () => void;
  suspend: () => void;
  resume: (approval: number | null, live: boolean) => void;
  update: (text: string) => void;
  instruction: (message: HTMLElement) => void;
  blocked: (reason: string) => void;
  review: (event: Review, decide: Decide | undefined) => void;
  started: (step: number, live: boolean) => void;
  output: (event: Output) => void;
  end: (label: string, explanation?: string) => void;
} {
  const element = document.createElement("div");
  const indicator = activityIndicator(model, elapsed);
  const history = activityHistory(element, indicator.status, source);

  let pending: {
    description: ToolDescription;
    card: HTMLElement;
    decide: Decide | undefined;
    running: boolean;
    showRunning: () => void;
  } | undefined;
  // Keep the request for its eventual output even after its buttons expire.
  let approval: HTMLElement | undefined;

  function dismiss() {
    approval = undefined;
    pending?.card.remove();
  }

  function stop() {
    dismiss();
    indicator.stop();
  }

  function suspend() {
    dismiss();
    indicator.resume("Connection lost. The request may have completed.");
  }

  function resume(step: number | null, live: boolean) {
    indicator.resume();
    if (!live) return;
    // A click might have been lost with the old socket. Only offer the
    // decision again if the server still has that exact question open.
    if (pending?.running) pending.showRunning();
    else if (pending && pending.description.request.step === step) review(pending.description.request, pending.decide);
  }

  function review(event: Review, decide: Decide | undefined) {
    dismiss();
    const description = describeTool(event, filenames);
    const { label, question, running, target } = description;
    const card = document.createElement("section");
    card.className = "approval";
    card.tabIndex = -1;
    card.ariaLabel = label;
    const heading = document.createElement("h2");
    heading.textContent = question;
    const note = document.createElement("p");
    note.textContent = description.note;
    if (event.kind === "listDir" && event.ignore.length) note.className = "listing-filters";
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    function respond(decision: Decision) {
      if (!decide || approval !== card || !card.isConnected) return;
      approval = undefined;
      if (!decide(decision)) {
        approval = card;
        return;
      }
      actions.replaceChildren();
      heading.textContent = decision === "deny" ? "Declined" : "Sending approval…";
      indicator.show(null);
    }
    card.append(heading, toolBlock(target), note, actions);
    pending = {
      description, card, decide, running: false,
      showRunning() {
        actions.replaceChildren();
        heading.textContent = running;
        indicator.show(null);
        if (!card.parentElement) element.append(card);
      },
    };
    // A past review still supplies the command and scope for its output.
    // Never attach a decision control for it, even between replay frames.
    if (!decide) return;
    actions.append(action("Deny", () => { respond("deny"); }), approvalButton(event, respond));
    approval = card;
    indicator.show("Waiting for approval");
    element.append(card);
  }

  // Only a server event proves that an approval reached the harness.
  // Keep this phase across socket loss without restoring the buttons.
  function started(step: number, live: boolean) {
    if (!pending || pending.description.request.step !== step) return;
    approval = undefined;
    pending.running = true;
    // A replayed start still matters if Stop arrived without a result.
    if (!live) return;
    pending.showRunning();
  }

  function output(event: Output) {
    if (!pending || pending.description.request.step !== event.step) return;
    const { description } = pending;
    dismiss();
    pending = undefined;
    indicator.show();
    history.output(description, event);
  }

  function end(label: string, explanation?: string) {
    indicator.finish(label);
    dismiss();
    // A queued result can arrive after the user clicks Stop. Wait for the end.
    if (pending?.running && pending.description.request.kind === "mcp") history.uncertainCall(pending.description);
    pending = undefined;
    history.finish(explanation);
  }

  return {
    element, get approval() { return approval; },
    stop, suspend, resume, review, started, output, end,
    update: history.update, instruction: history.instruction, blocked: history.blocked,
  };
}
