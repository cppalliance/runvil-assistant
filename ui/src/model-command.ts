type Match = { button: HTMLButtonElement; choose: () => void };

// While typing, keep the caret in the draft. A click or Enter replaces
// only the command up to that caret, leaving the rest of the message alone.
export function modelCommand(
  prompt: HTMLTextAreaElement,
  menu: HTMLElement,
  search: (query: string) => Match[] | undefined,
): void {
  const list = menu.querySelector("div");
  if (!list) throw new Error("Missing model results");
  let matches: Match[] = [];
  let index = 0;
  let caret: number | undefined;
  const dismiss = () => { if (caret !== undefined) menu.hidePopover(); };
  menu.onbeforetoggle = event => {
    if (event.newState !== "closed" || caret === undefined) return;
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
    if (!event.isTrusted || (event instanceof InputEvent && event.isComposing)) { dismiss(); return; }
    const end = prompt.selectionEnd;
    const draft = prompt.value;
    const command = /(?:^|\s)(\/model(?:[ \t]+([^\n]*))?)$/i.exec(draft.slice(0, end));
    if (!command?.[1] || prompt.selectionStart !== end) { dismiss(); return; }
    const result = search(command[2]?.trim() ?? "");
    if (!result) { dismiss(); return; }
    const start = end - command[1].length;
    caret = end;
    matches = result;
    menu.setAttribute("role", "listbox");
    prompt.setAttribute("aria-controls", menu.id);
    list.replaceChildren(...matches.map(({ button, choose }, position) => {
      button.id = menu.id + "-" + position.toString();
      button.tabIndex = -1;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      button.onmousedown = event => { event.preventDefault(); };
      button.onpointermove = () => { if (index !== position) highlight(position); };
      button.onclick = () => {
        if (caret !== end || prompt.value !== draft) { dismiss(); return; }
        menu.hidePopover();
        prompt.setRangeText("", start, end, "end");
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
        choose();
      };
      return button;
    }));
    if (!matches.length) {
      const empty = document.createElement("p");
      empty.setAttribute("role", "status");
      empty.textContent = "No models found";
      list.append(empty);
    }
    if (!menu.matches(":popover-open")) menu.showPopover();
    menu.scrollTop = 0;
    highlight(0);
  });
  prompt.addEventListener("blur", dismiss);
  prompt.addEventListener("selectionchange", () => {
    if (prompt.selectionEnd !== caret || prompt.selectionStart !== caret) dismiss();
  });
  prompt.addEventListener("keydown", event => {
    if (caret === undefined || event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) matches[index]?.button.click();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? -1 : 1;
      if (matches.length) highlight((index + delta + matches.length) % matches.length);
    }
  });
}
