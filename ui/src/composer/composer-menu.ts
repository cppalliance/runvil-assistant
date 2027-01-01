// Scope: Shared inline trigger autocomplete popover listbox for the prompt textarea.
// Excludes: Domain-specific @ file-mention and model-command providers (files/file-mentions.ts, models/recent-models.ts).
type Match = { button: HTMLButtonElement; replacement?: string; choose?: () => void };
export type ShowMatches = (matches: Match[], empty: string) => void;
type Results = { matches: Match[]; empty: string; cancel?: () => void };

// While typing, keep the caret in the draft. A click or Enter replaces
// only the command up to that caret, leaving the rest of the message alone.
export function composerMenu(
  prompt: HTMLTextAreaElement,
  menu: HTMLElement,
  trigger: RegExp,
  search: (query: string, show: ShowMatches, event: Event) => Results | undefined,
): () => void {
  const list = menu.querySelector("div");
  if (!list) throw new Error("Missing composer results");
  let cancel: (() => void) | undefined;
  let matches: Match[] = [];
  let index = 0;
  let caret: number | undefined;
  const dismiss = () => { if (caret !== undefined) menu.hidePopover(); };
  menu.onbeforetoggle = event => {
    if (event.newState !== "closed" || caret === undefined) return;
    cancel?.();
    cancel = undefined;
    caret = undefined;
    matches = [];
    prompt.removeAttribute("aria-controls");
    prompt.removeAttribute("aria-activedescendant");
  };
  function highlight(next: number) {
    matches[index]?.button.setAttribute("aria-selected", "false");
    index = next;
    const active = matches[index]?.button;
    if (!active) {
      prompt.removeAttribute("aria-activedescendant");
      return;
    }
    active.setAttribute("aria-selected", "true");
    prompt.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  }
  prompt.addEventListener("input", event => {
    if (!event.isTrusted || (event instanceof InputEvent && event.isComposing)) {
      dismiss();
      return;
    }
    const end = prompt.selectionEnd;
    const draft = prompt.value;
    const command = trigger.exec(draft.slice(0, end));
    if (!command?.[1] || prompt.selectionStart !== end) {
      dismiss();
      return;
    }
    cancel?.();
    cancel = undefined;
    const start = end - command[1].length;
    const show: ShowMatches = (result, empty) => {
      if (prompt.value !== draft || prompt.selectionStart !== end || prompt.selectionEnd !== end) return;
      render(result, empty, draft, start, end);
    };
    const results = search(command[2]?.trim() ?? "", show, event);
    if (!results) {
      dismiss();
      return;
    }
    cancel = results.cancel;
    show(results.matches, results.empty);
  });

  const render = (result: Match[], message: string, draft: string, start: number, end: number) => {
    if (!menu.matches(":popover-open")) menu.showPopover();
    caret = end;
    matches = result;
    menu.setAttribute("role", "listbox");
    prompt.setAttribute("aria-controls", menu.id);
    list.replaceChildren(...matches.map(({ button, replacement = "", choose }, position) => {
      button.id = menu.id + "-" + position.toString();
      button.tabIndex = -1;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      button.onmousedown = event => { event.preventDefault(); };
      button.onpointermove = () => { if (index !== position) highlight(position); };
      button.onclick = () => {
        if (caret !== end || prompt.value !== draft) {
          dismiss();
          return;
        }
        menu.hidePopover();
        prompt.setRangeText(replacement, start, end, "end");
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
        choose?.();
      };
      return button;
    }));
    if (!matches.length) {
      const empty = document.createElement("p");
      empty.setAttribute("role", "status");
      empty.textContent = message;
      list.append(empty);
    }
    menu.scrollTop = 0;
    highlight(0);
  };
  prompt.addEventListener("blur", dismiss);
  prompt.addEventListener("selectionchange", () => {
    if (prompt.selectionEnd !== caret || prompt.selectionStart !== caret) dismiss();
  });
  prompt.addEventListener("keydown", event => {
    if (caret === undefined || event.isComposing || event.altKey || event.metaKey || event.shiftKey) return;
    const previous = event.ctrlKey ? event.key === "p" : event.key === "ArrowUp";
    const next = event.ctrlKey ? event.key === "n" : event.key === "ArrowDown";
    if (event.ctrlKey && !previous && !next) return;
    const active = matches[index];
    // Tab completes text, but leaves action menus and empty lists normally.
    const complete = event.key === "Tab" && active?.replacement !== undefined && !active.button.disabled;
    if (event.key === "Enter" || complete) {
      event.preventDefault();
      if (!event.repeat) active?.button.click();
    } else if (previous || next) {
      event.preventDefault();
      const delta = previous ? -1 : 1;
      if (matches.length) highlight((index + delta + matches.length) % matches.length);
    }
  });
  return dismiss;
}
