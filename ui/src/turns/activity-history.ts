// Scope: Completed tool-call disclosures, consecutive tool-batch summaries, progress messages, file-viewer output snapshots, and uncertain-call warnings.
// Excludes: Live running cards, permission prompts, and status timers (activity.ts) and bulk disclosure toggle ownership (activity-disclosure.ts).

import { openFileButton } from "../files/file-snapshot";
import type { TurnEvent } from "../protocol";
import { copyButton } from "../shell/clipboard";
import type { TurnSource } from "../transcript/conversation-copy";
import { renderMarkdown } from "../transcript/markdown";
import { activityDisclosure, isActivityBulkToggle } from "./activity-disclosure";
import { permissionDetails, type ToolDescription } from "./tool-description";

export type Output = Extract<TurnEvent, { kind: "output" }>;

function executionTime(milliseconds: number) {
  if (milliseconds < 1000) return Math.round(milliseconds).toString() + "ms";
  if (milliseconds < 60_000) return (milliseconds / 1000).toFixed(1) + "s";
  const seconds = Math.floor(milliseconds / 1000);
  return Math.floor(seconds / 60).toString() + "m " + (seconds % 60).toString() + "s";
}

function toolBlock(text: string): HTMLPreElement {
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.textContent = text;
  pre.append(code);
  return pre;
}

function details(label: string) {
  const group = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = label;
  group.append(summary);
  group.ontoggle = () => {
    if (summary.hidden || !group.open || !group.isConnected || isActivityBulkToggle(group)) return;
    const scroll = group.closest(".transcript");
    if (!scroll) return;
    const viewport = scroll.getBoundingClientRect();
    const item = group.getBoundingClientRect();
    // Keep the footer above the floating down arrow without losing the heading.
    const offset = Math.min(item.bottom - viewport.bottom + 52, item.top - viewport.top);
    if (offset > 0) scroll.scrollTop += offset;
  };
  return { group, summary };
}

// Keep one disclosure while successful calls arrive. Names belong to plugins.
function toolSummary(summary: HTMLElement): (name: string) => void {
  const counts = new Map<string, number>();
  return name => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
    summary.textContent = [...counts]
      .map(([tool, count]) => tool + (count > 1 ? " × " + count.toString() : ""))
      .join(", ");
  };
}

function toolGroup() {
  const { group, summary } = details("");
  group.className = "tool-group";
  const count = toolSummary(summary);
  function append(name: string, item: HTMLDetailsElement) {
    count(name);
    group.append(item);
  }
  return { group, append };
}

// Successful tools share a disclosure until a message or a failed or declined call
// breaks the group. Copy follows the same order without including result text.
export function activityHistory(
  element: HTMLElement,
  status: HTMLElement,
  source: TurnSource,
  inProject: boolean,
): {
  instruction: (message: HTMLElement) => void;
  update: (text: string) => void;
  blocked: (reason: string) => void;
  output: (description: ToolDescription, event: Output) => void;
  uncertainCall: (description: ToolDescription) => void;
  finish: (explanation?: string) => void;
} {
  const disclosures = activityDisclosure(element);
  const segment = () => {
    const section = details("");
    section.group.className = "history";
    section.group.open = true;
    section.summary.hidden = true;
    return section;
  };
  let history = segment();
  let batch: ReturnType<typeof toolGroup> | undefined;
  element.append(status);

  function append(item: HTMLElement) {
    if (!history.group.parentElement) status.before(history.group);
    history.group.append(item);
  }

  // Keep each instruction visible even if earlier tools are folded.
  function instruction(message: HTMLElement) {
    batch = undefined;
    if (history.group.parentElement) {
      history.summary.textContent = "Previous messages";
      history.summary.className = "activity";
      history.summary.hidden = false;
      history = segment();
    }
    status.before(message);
  }

  function update(text: string) {
    if (!text.trim()) return;
    source.progress(text);
    batch = undefined;
    const message = document.createElement("div");
    message.className = "progress-message";
    renderMarkdown(message, text);
    append(message);
  }

  function blocked(reason: string) {
    batch = undefined;
    const item = details("Tool request blocked");
    const note = document.createElement("p");
    note.textContent = reason;
    item.group.append(note);
    append(item.group);
    source.progress(item.summary.textContent + ". " + reason);
  }

  function output(description: ToolDescription, event: Output) {
    const { tool, permissions } = description;
    source.tool(description, event.outcome);
    const prefix = { completed: "Completed", failed: "Failed", declined: "Declined" };
    const item = details(prefix[event.outcome] + " · " + tool);
    for (const { request, approved } of permissions) {
      const decision = document.createElement("p");
      decision.textContent =
        approved === undefined
          ? "Permission requested"
          : !approved
            ? "Permission denied"
            : request.automatic
              ? "Approved automatically"
              : "Permission approved";
      item.group.append(decision, permissionDetails(request, inProject));
    }
    const result = document.createElement("div");
    result.className = "shell-result";
    const body = document.createElement("div");
    body.className = "output";
    body.append(toolBlock(event.text || "No output"));
    if (event.text) body.append(copyButton(event.text, "Copy output"));
    result.append(body);
    const footer = document.createElement("div");
    footer.className = "output-footer";
    if (event.text) {
      const view = openFileButton({
        name: tool + " output (" + description.step.toString() + ")",
        text: event.text,
      });
      view.textContent = view.title = "View output in Files";
      view.ariaLabel = "View output in Files";
      footer.append(view);
    }
    const outcome = document.createElement("span");
    outcome.className = "output-status";
    outcome.textContent = prefix[event.outcome];
    footer.append(outcome);
    if (event.durationMs != null && Number.isFinite(event.durationMs) && event.durationMs >= 0) {
      const duration = document.createElement("span");
      duration.className = "output-duration";
      duration.textContent = executionTime(event.durationMs);
      duration.title = "Tool execution time; excludes approval wait";
      footer.append(duration);
    }
    result.append(footer);
    item.group.append(result);
    if (event.outcome === "completed") {
      if (!batch) {
        batch = toolGroup();
        append(batch.group);
      }
      batch.append(tool, item.group);
    } else {
      batch = undefined;
      append(item.group);
    }
  }

  function uncertainCall({ tool, permissions }: ToolDescription) {
    const item = details("Outcome unknown · " + tool);
    item.group.className = "history";
    for (const { request } of permissions) {
      item.group.append(permissionDetails(request, inProject));
    }
    const note = document.createElement("p");
    note.role = "status";
    note.textContent = "The tool may have made changes. Check before retrying.";
    element.append(item.group, note);
    source.uncertainCall(item.summary.textContent, note.textContent);
  }

  function finish(explanation?: string) {
    const disclosure = element.contains(history.group);
    if (disclosure) {
      history.summary.textContent = status.textContent;
      history.summary.title = status.title;
      history.summary.className = "activity";
      history.summary.hidden = false;
      // Never fold away a result the user opened while the turn was running.
      history.group.open = !!history.group.querySelector("details[open], :focus");
      status.remove();
    }
    if (explanation) {
      const target = disclosure ? history.summary : status;
      target.title = status.title + "\n" + explanation;
      target.setAttribute("aria-description", explanation);
    }
    disclosures.complete();
  }

  return { instruction, update, blocked, output, uncertainCall, finish };
}
