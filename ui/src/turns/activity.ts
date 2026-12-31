import { activityHistory, type Output } from "./activity-history";
import { activityIndicator } from "./activity-indicator";
import type { TurnSource } from "../transcript/conversation-copy";
import type { Decision, Resume, TurnEvent } from "../protocol";
import { permissionDetails, type Permission, type ToolDescription } from "./tool-description";

type Decide = (decision: Decision) => boolean;
type ToolStarted = Extract<TurnEvent, { kind: "toolStarted" }>;

export function activity(model: string, inProject: boolean, source: TurnSource, elapsed: () => string): {
  element: HTMLElement;
  readonly approval: HTMLElement | undefined;
  toolStarted: (event: ToolStarted, live: boolean) => void;
  permission: (event: Permission, decide: Decide | undefined) => void;
  permissionResolved: (event: Extract<TurnEvent, { kind: "permissionResolved" }>, live: boolean) => void;
  approvalsForTurn: (event: Extract<TurnEvent, { kind: "approvalsForTurn" }>, live: boolean) => void;
  started: (step: number, live: boolean) => void;
  toolProgress: (event: Extract<TurnEvent, { kind: "toolProgress" }>, live: boolean) => void;
  output: (event: Output) => void;
  stop: () => void;
  suspend: () => void;
  resume: (scope: Pick<Resume, "approval" | "approvalsForTurn">, live: boolean) => void;
  end: (label: string, explanation?: string) => void;
  update: (text: string) => void;
  instruction: (message: HTMLElement) => void;
  blocked: (reason: string) => void;
} {
  const element = document.createElement("div");
  const indicator = activityIndicator(model, elapsed);
  const history = activityHistory(element, indicator.status, source, inProject);
  let pending: {
    description: ToolDescription;
    running: boolean;
    question?: { event: Permission; decide: Decide | undefined };
    progress: string;
  } | undefined;
  let approval: HTMLElement | undefined;
  let card: HTMLElement | undefined;
  let scopeRecorded = false;
  let scopeState: "none" | "sending" | "active" | "unknown" = "none";
  let scopeNotice: HTMLElement | undefined;

  function showScope(state: typeof scopeState) {
    scopeState = state;
    scopeNotice?.remove();
    scopeNotice = undefined;
    if (state !== "active" && state !== "unknown") return;
    scopeNotice = document.createElement("aside");
    const status = document.createElement("p");
    status.role = "status";
    status.textContent = state === "active" ? "Approvals allowed for this turn."
      : "Connection lost. Reconnect to confirm this turn’s approval scope.";
    scopeNotice.append(status);
    if (state === "active") {
      const ending = document.createElement("p");
      ending.textContent = "Ends when this turn finishes or stops.";
      scopeNotice.append(ending);
    }
    element.append(scopeNotice);
  }

  function dismiss() {
    approval = undefined;
    card?.remove();
    card = undefined;
  }

  function showRunning() {
    dismiss();
    if (!pending) return;
    card = document.createElement("section");
    card.className = "approval tool-running";
    const heading = document.createElement("h2");
    heading.textContent = "Running " + pending.description.tool;
    const progress = document.createElement("p");
    progress.className = "tool-progress";
    progress.role = "status";
    progress.textContent = pending.progress;
    card.append(heading, progress);
    element.append(card);
    indicator.show(null);
  }

  function toolStarted(event: ToolStarted, live: boolean) {
    if (pending?.description.step === event.step) return;
    dismiss();
    pending = { description: { step: event.step, tool: event.name, permissions: [] }, running: true, progress: "" };
    if (live) showRunning();
  }

  function showQuestion() {
    dismiss();
    if (!pending?.question) return;
    const { event, decide } = pending.question;
    if (!decide) return;
    const section = document.createElement("section");
    section.className = "approval";
    section.tabIndex = -1;
    section.ariaLabel = "Permission requested · " + pending.description.tool;
    const heading = document.createElement("h2");
    heading.textContent = "Allow " + pending.description.tool + "?";
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const turnHelp = document.createElement("p");
    turnHelp.id = "turn-approval-help-" + crypto.randomUUID();
    turnHelp.textContent = "Allow remaining approvals for this turn covers this request and all later tool approval requests in this turn. Other chats and future turns keep their existing approval settings.";
    for (const [label, decision] of [
      ["Deny", "deny"], ["Allow once", "once"], ["Allow remaining approvals for this turn", "turn"],
      ["Disable approvals until restart", "disableApprovals"],
    ] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      if (decision === "once") button.className = "allow";
      if (decision === "turn") {
        button.setAttribute("aria-describedby", turnHelp.id);
      }
      button.onclick = () => {
        if (approval !== section || !section.isConnected || !decide(decision)) return;
        if (decision === "turn") showScope("sending");
        approval = undefined;
        actions.replaceChildren();
        heading.textContent = "Sending decision…";
        indicator.show(null);
      };
      actions.append(button);
    }
    section.append(heading, permissionDetails(event), turnHelp, actions);
    card = approval = section;
    indicator.show("Waiting for approval");
    element.append(section);
  }

  function permission(event: Permission, decide: Decide | undefined) {
    if (!pending || pending.description.step !== event.step) return;
    // Replayed or duplicate questions must never replace a newer decision.
    if (pending.description.permissions.some(item => item.request.request >= event.request)) return;
    pending.description.permissions.push({ request: event });
    pending.question = { event, decide };
    showQuestion();
  }

  function permissionResolved(event: Extract<TurnEvent, { kind: "permissionResolved" }>, live: boolean) {
    if (!pending || pending.description.step !== event.step) return;
    const permission = pending.description.permissions.find(item => item.request.request === event.request);
    if (permission) permission.approved = event.approved;
    if (pending.question?.event.request !== event.request) return;
    delete pending.question;
    dismiss();
    if (live) showRunning();
  }

  function started(step: number, live: boolean) {
    if (!pending || pending.description.step !== step) return;
    pending.running = true;
    if (live && !pending.question) showRunning();
  }

  function toolProgress(event: Extract<TurnEvent, { kind: "toolProgress" }>, live: boolean) {
    if (!pending || pending.description.step !== event.step) return;
    pending.progress = event.text;
    if (live && !pending.question) showRunning();
  }

  function output(event: Output) {
    if (!pending || pending.description.step !== event.step) return;
    history.output(pending.description, event);
    dismiss();
    pending = undefined;
    indicator.show();
  }

  return {
    element, get approval() { return approval; },
    toolStarted, permission, permissionResolved, started, toolProgress, output,
    approvalsForTurn(_event, live) {
      scopeRecorded = true;
      if (live) showScope("active");
    },
    stop() { dismiss(); indicator.stop(); },
    suspend() {
      dismiss();
      if (scopeState !== "none") showScope("unknown");
      indicator.resume(scopeState === "unknown" ? "" : "Connection lost. The request may have completed.");
    },
    resume(scope, live) {
      dismiss();
      scopeRecorded ||= scope.approvalsForTurn;
      showScope(scope.approvalsForTurn ? "active" : "none");
      indicator.resume();
      if (!live || !pending) return;
      const question = pending.question?.event;
      const key = scope.approval;
      if (question && key?.step === question.step && key.request === question.request) showQuestion();
      else if (!question) showRunning();
    },
    end(label: string, explanation?: string) {
      showScope("none");
      if (scopeRecorded) history.update("Remaining approvals were allowed for this turn.");
      indicator.finish(label);
      dismiss();
      if (pending?.running) history.uncertainCall(pending.description);
      pending = undefined;
      history.finish(explanation);
    },
    update: history.update, instruction: history.instruction, blocked: history.blocked,
  };
}
