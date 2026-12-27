import type { Event } from "./protocol";

type Review = Extract<Event, { kind: "review" }>;
type Output = Extract<Event, { kind: "output" }>;

function block(text: string) {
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
    if (!group.open || !group.isConnected) return;
    const scroll = group.closest(".transcript");
    if (!scroll) return;
    const viewport = scroll.getBoundingClientRect();
    const item = group.getBoundingClientRect();
    // Reveal the new details without scrolling past their own heading.
    const offset = Math.min(item.bottom - viewport.bottom + 8, item.top - viewport.top);
    if (offset > 0) scroll.scrollTop += offset;
  };
  return { group, summary };
}

function action(label: string, respond: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.onclick = respond;
  return button;
}

export function activity(filename?: string): {
  element: HTMLElement;
  status: HTMLElement;
  review: (event: Review, decide: (allow: boolean) => boolean) => HTMLElement;
  output: (event: Output) => void;
  end: () => void;
} {
  const element = document.createElement("div");
  const status = document.createElement("p");
  status.className = "activity";
  const history = details("");
  const commands = details("");
  history.group.className = "history";
  commands.group.hidden = true;
  history.group.append(commands.group);
  element.append(status);
  let approved = 0;
  let pending: { step: number; card: HTMLElement; command: string; directory: string } | undefined;

  function review(event: Review, decide: (allow: boolean) => boolean) {
    const { step, command, directory } = event;
    const card = document.createElement("section");
    card.className = "approval";
    card.tabIndex = -1;
    card.setAttribute("aria-label", "Command approval");
    const heading = document.createElement("h2");
    heading.textContent = "Allow Runvil to run this command?";
    const note = document.createElement("p");
    note.textContent = "Shell · In-memory files only · Working directory " + directory;
    if (filename) note.append(" · File copy /" + filename);
    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    function respond(allow: boolean) {
      if (!decide(allow)) return;
      actions.replaceChildren();
      heading.textContent = allow ? "Running command…" : "Declined";
    }
    const allow = action("Allow once", () => { respond(true); });
    allow.className = "allow";
    actions.append(action("Deny", () => { respond(false); }), allow);
    card.append(heading, block(command), note, actions);
    pending = { step, card, command, directory };
    status.textContent = "Waiting for approval";
    element.append(card);
    return card;
  }

  function output(event: Output) {
    if (!pending || pending.step !== event.step) return;
    const { card, command, directory } = pending;
    pending = undefined;
    card.remove();
    status.textContent = "Working…";
    const item = details((event.approved ? "Shell" : "Declined") + " · " + command);
    const location = document.createElement("p");
    location.textContent = "Working directory " + directory;
    item.group.append(location, block(command), block(event.text));
    if (event.approved) {
      approved++;
      commands.summary.textContent = approved === 1 ? "Ran a command" : "Ran " + approved.toString() + " commands";
      commands.group.hidden = false;
      commands.group.append(item.group);
    } else {
      history.group.append(item.group);
    }
    if (!element.contains(history.group)) element.append(history.group);
    history.summary.textContent = "Activity";
  }

  function end() {
    if (pending) {
      pending.card.remove();
      pending = undefined;
    }
    if (element.contains(history.group)) {
      history.summary.textContent = status.textContent;
      history.summary.title = status.title;
      history.summary.className = "activity";
      status.remove();
    }
  }

  return { element, status, review, output, end };
}
