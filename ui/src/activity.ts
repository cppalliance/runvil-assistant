import { renderMarkdown } from "./markdown";
import { copyButton } from "./clipboard";
import { menuNavigation } from "./menus";
import { referenceButton } from "./project-reference";
import type { TurnSource } from "./conversation-copy";
import type { Decision, Event } from "./protocol";

type Review = Extract<Event, { kind: "mcp" | "review" | "read" | "listDir" | "glob" | "grep" | "passages" }>;
type Decide = (decision: Decision) => boolean;
type Output = Extract<Event, { kind: "output" }>;

function describe(event: Review) {
  if (event.kind === "mcp") {
    const tool = event.server + " · " + event.tool;
    const detail = "MCP server " + JSON.stringify(event.server) + " · Tool " + JSON.stringify(event.tool);
    return { tool, target: event.arguments, detail };
  }
  if (event.kind === "review") {
    const limit = event.timeoutMs % 1000 === 0
      ? (event.timeoutMs / 1000).toString() + " s" : event.timeoutMs.toString() + " ms";
    const detail = "Working directory " + event.directory + " · Time limit " + limit;
    return { tool: "Shell", target: event.command, detail };
  }
  if (event.kind === "passages") {
    if (event.project !== null) {
      return { tool: "SearchProjectFile", target: event.query, detail: "Project " + event.project + " · " + event.path };
    }
    return { tool: "SearchAttachment", target: event.query, detail: "In-memory file only · " + event.path };
  }
  if (event.kind === "grep") {
    const scope = event.project === null ? "In-memory file only" : "Project " + event.project;
    const detail = [scope, event.path, ...event.options].join(" · ");
    // Keep line endings distinct from literal escapes, even in a one-line summary.
    const multiline = event.options.includes("multiline=true");
    const target = multiline ? JSON.stringify(event.pattern) : event.pattern;
    return { tool: "Grep", target, detail, multiline, searchPath: event.path };
  }
  if (event.kind === "glob") {
    const detail = "Project " + event.project + " · " + event.path + " · Include subfolders";
    return { tool: "Glob", target: event.pattern, detail };
  }
  if (event.kind === "listDir") {
    const filters = event.ignore.length ? " · Exclude " + event.ignore.join(", ") : "";
    return { tool: "ListDir", target: event.path, detail: "Project " + event.project + " · Include subfolders" + filters };
  }
  const range = [];
  if (event.project !== null) range.push("Project " + event.project, "Read-only");
  if (event.offset !== null) range.push("Offset " + event.offset.toString());
  if (event.limit !== null) range.push("Limit " + event.limit.toString());
  if (event.offset === null && event.limit === null) range.push("Whole file");
  if (event.automatic) range.push("Allowed for this turn");
  return { tool: "Read", target: event.path, detail: range.join(" · ") };
}

function block(text: string) {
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
  const pre = block(text || "No output");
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
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(icon.namespaceURI, "path");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.classList.add("tool-icon");
  icon.setAttribute("aria-hidden", "true");
  path.setAttribute("d", first.kind === "glob" || first.kind === "grep" || first.kind === "passages"
    ? "M15 8.8a6.2 6.2 0 1 1-12.4 0 6.2 6.2 0 1 1 12.4 0Zm-1.8 4.4 4.3 4.3"
    : first.kind === "listDir"
    ? "M2 5a2 2 0 0 1 2-2h3l3 3h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 8h16"
    : first.kind === "read"
    ? "M6 2h6l4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 2v5h5M7 10h6M7 13h4"
    : "M4.5 3.5h11A2.5 2.5 0 0 1 18 6v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 2 14V6a2.5 2.5 0 0 1 2.5-2.5ZM5.5 7l3 3-3 3m5 0h4");
  icon.append(path);
  const label = document.createTextNode("");
  summary.append(icon, label);
  const paths = new Set<string>();
  const counts = new Map<Exclude<Review["kind"], "grep" | "passages">, number>();

  function append(request: Review, item: HTMLDetailsElement) {
    if (request.kind === "read") paths.add(request.path);
    const category = request.kind === "grep" || request.kind === "passages" ? "glob" : request.kind;
    counts.set(category, category === "read" ? paths.size : (counts.get(category) ?? 0) + 1);
    const parts = Array.from(counts, ([kind, total], index) => {
      const count = total.toString();
      let text: string;
      switch (kind) {
        case "read": text = total === 1 ? "Read a file" : "Read " + count + " files"; break;
        case "listDir": text = total === 1 ? "Listed files" : "Listed files " + count + " times"; break;
        case "glob": text = total === 1 ? "Searched files" : "Searched files " + count + " times"; break;
        case "mcp": text = total === 1 ? "Called an MCP tool" : "Made " + count + " MCP calls"; break;
        case "review": text = total === 1 ? "Ran a command" : "Ran " + count + " commands"; break;
      }
      return index ? text.toLowerCase() : text;
    });
    label.textContent = parts.join(", ");
    group.append(item);
  }
  return { group, append };
}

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

function indicator(model: string, elapsed: () => string) {
  const status = document.createElement("p");
  status.className = "activity";
  status.title = model;
  let visible = false;
  let thinking = false;
  let timer: number | undefined;

  // Measure from turn start, including time spent in another chat or
  // behind a hidden window. A timer is readable without announcing ticks.
  function tick() {
    const time = elapsed();
    if (time === "0s") return;
    status.role = "timer";
    status.textContent = "Working for " + time;
  }
  function refresh() {
    clearInterval(timer);
    const active = thinking && visible && !document.hidden;
    status.classList.toggle("thinking", active);
    if (!active) return;
    tick();
    timer = window.setInterval(tick, 1000);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    refresh();
  });
  observer.observe(status);
  document.addEventListener("visibilitychange", refresh);

  let stopping = false;
  // A running tool card supplies its own status.
  function show(label?: string | null) {
    const message = stopping ? "Stopping…" : label;
    thinking = message === undefined;
    status.hidden = message === null;
    status.role = "status";
    status.textContent = message === null ? "" : message ?? "Thinking";
    refresh();
  }
  function stop() {
    stopping = true;
    show();
  }
  function resume(label?: string) {
    stopping = false;
    show(label);
  }
  function finish(label: string) {
    observer.disconnect();
    document.removeEventListener("visibilitychange", refresh);
    resume(label);
  }
  show();
  return { status, show, finish, stop, resume };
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
  const { status, show, finish, stop: showStopping, resume: reset } = indicator(model, elapsed);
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

  let pending: {
    event: Review;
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
    showStopping();
  }

  function suspend() {
    dismiss();
    reset("Connection lost. The request may have completed.");
  }

  function resume(step: number | null, live: boolean) {
    reset();
    if (!live) return;
    // A click might have been lost with the old socket. Only offer the
    // decision again if the server still has that exact question open.
    if (pending?.running) pending.showRunning();
    else if (pending && pending.event.step === step) review(pending.event, pending.decide);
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

  function review(event: Review, decide: Decide | undefined) {
    dismiss();
    const { tool, target, detail } = describe(event);
    const copy = {
      mcp: ["MCP tool approval", "Allow this MCP tool call?", "Calling MCP tool…"],
      review: ["Command approval", "Allow Runvil to run this command?", "Running command…"],
      read: ["File read approval", "Allow Runvil to read this file?", "Reading file…"],
      listDir: ["Directory listing approval", "Allow Runvil to list this directory?", "Listing files…"],
      glob: ["File search approval", "Allow Runvil to search file names?", "Searching files…"],
      grep: ["Content search approval", "Allow Runvil to search file contents?", "Searching file contents…"],
      passages: ["Passage search approval", "Allow Runvil to find relevant passages?", "Searching file contents…"],
    } as const;
    const [label, question, running] = copy[event.kind];
    const card = document.createElement("section");
    card.className = "approval";
    card.tabIndex = -1;
    const automatic = "automatic" in event && event.automatic;
    card.ariaLabel = automatic ? (event.kind === "read" ? "Reading file" : "Running command") : label;
    const heading = document.createElement("h2");
    heading.textContent = question;
    const note = document.createElement("p");
    if (event.kind === "mcp") {
      note.textContent = detail + ". These arguments go to the server. The result goes to the model. This call may change external data.";
    } else if (event.kind === "passages") {
      const scope = event.project === null
        ? "Runvil will rank passages by keyword in this copy."
        : "Runvil will read this file and rank passages by keyword.";
      note.textContent = tool + " · " + detail + ". " + scope
        + " Up to 3 passages of 900 characters each, including surrounding text, will be sent to the model.";
    } else if (event.kind === "grep" && event.project === null) {
      note.textContent = "Grep · " + detail + ". Only this temporary file will be searched. Results sent to the model can include matching lines and surrounding text.";
    } else if (event.kind === "grep") {
      const filtered = event.options.some(option => /^(?:glob|type)=".+"$/u.test(option));
      const scope = filtered
        ? "File filters require a folder. Runvil searches only files that match every filter, including those in subfolders or ignored by Git."
        : "Searches this path, including subfolders and ignored files.";
      note.textContent = "Grep · " + detail + ". " + scope
        + " Results sent to the model can include file paths, matching lines and surrounding text.";
    } else if (event.kind === "glob") {
      note.textContent = "Glob · " + detail + ". Matching file paths will be sent to the model.";
    } else if (event.kind === "listDir") {
      note.textContent = "ListDir · " + detail + ". File and folder names will be sent to the model.";
    } else if (event.kind === "read" && event.project !== null) {
      note.textContent = "Read · " + detail + ". The result will be sent to the model.";
    } else note.textContent = tool + " · In-memory files only · " + detail;
    if (event.kind === "review") {
      if (event.automatic) note.append(" · Allowed for this turn");
      for (const filename of filenames) note.append(" · File copy /" + filename);
      if (filenames.length) note.append(". Shell can read all these copies and share command output with the model.");
    } else if (event.kind === "read" && event.project === null) {
      note.append(". The requested text will be sent to the model.");
    }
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
      show(null);
    }
    card.append(heading, block(target), note, actions);
    pending = {
      event, card, decide, running: false,
      showRunning() {
        actions.replaceChildren();
        heading.textContent = running;
        show(null);
        if (!card.parentElement) element.append(card);
      },
    };
    // A past review still supplies the command and scope for its output.
    // Never attach a decision control for it, even between replay frames.
    if (!decide) return;
    actions.append(action("Deny", () => { respond("deny"); }), approvalButton(event, respond));
    approval = card;
    show("Waiting for approval");
    element.append(card);
  }

  // Only a server event proves that an approval reached the harness.
  // Keep this phase across socket loss without restoring the buttons.
  function started(step: number, live: boolean) {
    if (!pending || pending.event.step !== step) return;
    approval = undefined;
    pending.running = true;
    // A replayed start still matters if Stop arrived without a result.
    if (!live) return;
    pending.showRunning();
  }

  function output(event: Output) {
    if (!pending || pending.event.step !== event.step) return;
    const { event: request } = pending;
    const { tool, target, detail, multiline, searchPath } = describe(request);
    source.tool(tool, target, event.outcome, event.exit, searchPath);
    dismiss();
    pending = undefined;
    show();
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
      const link = referenceButton(request.path);
      link.role = "link";
      item.summary.replaceChildren(label + " · ", link);
    }
    if (searchPath) item.summary.title = summary;
    const location = document.createElement("p");
    if (request.kind === "review") {
      const name = document.createElement("span");
      name.textContent = tool;
      const limits = document.createElement("span");
      limits.textContent = detail;
      location.append(name, " · ", limits);
      if (request.automatic) location.append(" · Allowed for this turn");
    } else location.textContent = detail;
    item.group.append(location);
    if (request.kind !== "review") {
      const result = document.createElement("div");
      result.className = "shell-result";
      if (request.kind === "passages") result.classList.add("passages");
      if (request.kind === "mcp" || multiline) result.append(block(target));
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

  function uncertainCall(request: Extract<Review, { kind: "mcp" }>) {
    const { tool, target, detail } = describe(request);
    const item = details("Outcome unknown · " + tool);
    item.group.className = "history";
    const location = document.createElement("p");
    location.textContent = detail;
    const args = document.createElement("div");
    args.className = "shell-result";
    args.append(block(target));
    item.group.append(location, args);
    const note = document.createElement("p");
    note.role = "status";
    note.textContent = "The server may have made changes. Check before retrying.";
    element.append(item.group, note);
    source.progress(item.summary.textContent + ". " + note.textContent);
  }

  function end(label: string, explanation?: string) {
    finish(label);
    dismiss();
    // A queued result can arrive after the user clicks Stop. Wait for the end.
    if (pending?.running && pending.event.kind === "mcp") uncertainCall(pending.event);
    pending = undefined;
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
      target.title = model + "\n" + explanation;
      target.setAttribute("aria-description", explanation);
    }
  }

  return { element, get approval() { return approval; }, stop, suspend, resume, update, instruction, blocked, review, started, output, end };
}
