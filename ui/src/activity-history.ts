import { copyButton } from "./clipboard";
import type { TurnSource } from "./conversation-copy";
import { renderMarkdown } from "./markdown";
import { referenceButton } from "./project-reference";
import type { Event } from "./protocol";
import type { ToolDescription } from "./tool-description";
import { toolSummary, type Review } from "./tool-summary";

export type Output = Extract<Event, { kind: "output" }>;

export function toolBlock(text: string): HTMLPreElement {
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.textContent = text;
  pre.append(code);
  return pre;
}

// Only the history panel folds. Approval must always show every line.
function foldCommand(pre: HTMLPreElement, command: string) {
  pre.classList.add("folded");
  const layout = new ResizeObserver(() => {
    const clipped = pre.scrollHeight > pre.clientHeight;
    if (clipped) {
      pre.tabIndex = 0;
      pre.setAttribute("role", "button");
      pre.setAttribute("aria-label", "$ " + command);
      pre.setAttribute("aria-expanded", "false");
    } else {
      pre.removeAttribute("tabindex");
      clear();
    }
  });
  layout.observe(pre);
  function clear() {
    pre.removeAttribute("role");
    pre.removeAttribute("aria-label");
    pre.removeAttribute("aria-expanded");
  }
  function reveal() {
    if (!pre.hasAttribute("aria-expanded")) return;
    layout.disconnect();
    pre.classList.remove("folded");
    pre.tabIndex = -1;
    clear();
    pre.onclick = null;
    pre.onkeydown = null;
  }
  pre.onclick = reveal;
  pre.onkeydown = event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    reveal();
  };
}

function shellLine(text: string, command: boolean) {
  const line = document.createElement("div");
  line.className = command ? "script" : "output";
  const pre = toolBlock(text || "No output");
  if (command) foldCommand(pre, text);
  line.append(pre);
  if (text) line.append(copyButton(text, command ? "Copy command" : "Copy output"));
  return line;
}

function commandSummary(command: string, event: Output): string {
  if (event.outcome === "declined") return "Declined " + command;
  if (event.outcome === "failed" || (event.exit !== null && event.exit !== 0)) {
    return "Command failed (" + command + ")";
  }
  const seconds = Math.floor((event.durationMs ?? 0) / 1000);
  return "Ran " + command + (seconds ? " in " + seconds.toString() + "s" : "");
}

function shellResult(command: string, event: Output) {
  const panel = document.createElement("div");
  panel.className = "shell-result";
  panel.append(shellLine(command, true), shellLine(event.text, false));
  if (event.exit !== null) {
    const footer = document.createElement("p");
    footer.textContent = "Exit code " + event.exit.toString();
    panel.append(footer);
  }
  return panel;
}

function details(label: string) {
  const group = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = label;
  group.append(summary);
  group.ontoggle = () => {
    if (summary.hidden || !group.open || !group.isConnected) return;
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

function toolGroup(first: Review) {
  const { group, summary } = details("");
  group.className = "tool-group";
  const count = toolSummary(summary, first);
  function append(request: Review, item: HTMLDetailsElement) {
    count(request);
    group.append(item);
  }
  return { group, append };
}

// Successful tools share a disclosure until a message or a failed or declined call
// breaks the group. Copy follows the same order without including result text.
export function activityHistory(element: HTMLElement, status: HTMLElement, source: TurnSource): {
  instruction: (message: HTMLElement) => void;
  update: (text: string) => void;
  blocked: (reason: string) => void;
  output: (description: ToolDescription, event: Output) => void;
  uncertainCall: (description: ToolDescription) => void;
  finish: (explanation?: string) => void;
} {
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
    const { request, tool, target, detail, scope, multiline } = description;
    source.tool(description, event.outcome, event.exit);
    const searchPath = scope?.inSummary ? scope.path : undefined;
    const outcome = { completed: tool, failed: tool + " failed", declined: "Declined" };
    const label = outcome[event.outcome];
    let summary = label + " · " + target;
    if (searchPath) summary += " in " + searchPath;
    if (request.kind === "review") summary = commandSummary(target, event);
    if (request.kind === "mcp") summary = event.outcome === "declined" ? "Declined · " + tool : label;
    const item = details(summary);
    // Only a completed project Read identifies a file. Never infer a path
    // from output text, including paths printed by Shell or an MCP tool.
    if (request.kind === "read" && request.project !== null && event.outcome === "completed") {
      const link = referenceButton(request.path, target);
      link.title = target;
      link.role = "link";
      item.summary.replaceChildren(label + " · ", link);
    }
    if (request.kind === "mcp") item.summary.classList.add("mcp-call");
    if (searchPath) item.summary.title = summary;
    const location = document.createElement("p");
    if (request.kind === "review") {
      const name = document.createElement("span");
      name.textContent = tool;
      const limits = document.createElement("span");
      limits.textContent = detail;
      location.append(name, " · ", limits);
      if (request.automatic) location.append(" · Allowed for this turn");
    } else {
      if (request.kind === "listDir" && request.ignore.length) location.className = "listing-filters";
      location.textContent = detail;
    }
    item.group.append(location);
    if (request.kind !== "review") {
      const result = document.createElement("div");
      result.className = "shell-result";
      if (request.kind === "passages") result.classList.add("passages");
      if (request.kind === "mcp" || multiline) result.append(toolBlock(target));
      result.append(shellLine(event.text, false));
      item.group.append(result);
    } else {
      item.group.append(shellResult(target, event));
    }
    if (event.outcome === "completed") {
      if (!batch) {
        batch = toolGroup(request);
        append(batch.group);
      }
      batch.append(request, item.group);
    } else {
      batch = undefined;
      append(item.group);
    }
  }

  function uncertainCall({ tool, target, detail }: ToolDescription) {
    const item = details("Outcome unknown · " + tool);
    item.summary.classList.add("mcp-call");
    item.group.className = "history";
    const location = document.createElement("p");
    location.textContent = detail;
    const args = document.createElement("div");
    args.className = "shell-result";
    args.append(toolBlock(target));
    item.group.append(location, args);
    const note = document.createElement("p");
    note.role = "status";
    note.textContent = "The server may have made changes. Check before retrying.";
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
  }

  return { instruction, update, blocked, output, uncertainCall, finish };
}
