// Scope: Modal command-palette dialog filtering, IME/Enter handoff, and focus/selection restoration.
// Excludes: Command inventory and global shortcut dispatch (shortcuts.ts), and other pickers (search.ts).
const groupIcons = {
  Chat: "M3 3h14v10H8l-5 4Z",
  Navigation: "M3 10h14m-5-5 5 5-5 5",
  Panels: "M3 3h14v14H3Zm8 0v14",
  Project: "M2 5h6l2 2h8v10H2Z",
  Configure: "M3 5h14M3 10h14M3 15h14M7 3v4m6 1v4m-6 1v4",
  App: "M3 3h14v14H3Zm0 4h14",
};

export type PaletteCommand = {
  id: string;
  title: string;
  keys?: string;
  group?: keyof typeof groupIcons;
  run: (() => void) | undefined;
};

// A picker over existing callbacks, not an alternate command dispatcher.
export function commandPalette(
  dialog: HTMLDialogElement,
  entries: () => readonly PaletteCommand[],
  fallback: HTMLElement,
): () => void {
  const input = dialog.querySelector("input");
  const results = dialog.querySelector<HTMLElement>('[role="listbox"]');
  const empty = dialog.querySelector<HTMLElement>('[role="status"]');
  const close = dialog.querySelector("button");
  if (!input || !results || !empty || !close) throw new Error("Missing command palette controls");
  let rows: { command: PaletteCommand; button: HTMLButtonElement }[] = [];
  let current = -1;
  results.tabIndex = 0;
  const highlight = (index: number, scroll = true) => {
    rows[current]?.button.setAttribute("aria-selected", "false");
    current = index;
    const row = rows[index];
    for (const control of [input, results]) {
      if (row) control.setAttribute("aria-activedescendant", row.button.id);
      else control.removeAttribute("aria-activedescendant");
    }
    row?.button.setAttribute("aria-selected", "true");
    if (scroll) row?.button.scrollIntoView({ block: "nearest" });
  };
  const choose = (command: PaletteCommand) => {
    if (!dialog.open || composing) return;
    if (!entries().find(entry => entry.id === command.id)?.run) {
      showCommands(false);
      return;
    }
    selected = command.id;
    dialog.close();
  };
  let previous: HTMLElement | undefined;
  let restoreSelection: (() => void) | undefined;
  let selected: string | undefined;
  let composing = false;
  let handoffEnter = false;
  const restore = () => {
    const target = previous?.isConnected && previous.checkVisibility() ? previous : fallback;
    target.focus({ preventScroll: true });
  };
  const showCommands = (selectFirst = true) => {
    const query = input.value.trim().toLocaleLowerCase();
    const available = entries().filter(entry => entry.run && entry.title.toLocaleLowerCase().includes(query));
    rows = [];
    results.replaceChildren();
    empty.hidden = available.length !== 0;
    for (const [group, pathData] of Object.entries(groupIcons)) {
      const commands = available.filter(entry => (entry.group ?? "App") === group);
      if (!commands.length) continue;
      const section = document.createElement("div");
      section.setAttribute("role", "group");
      section.setAttribute("aria-label", group);
      const heading = document.createElement("div");
      heading.className = "command-group-title";
      heading.textContent = group;
      heading.setAttribute("aria-hidden", "true");
      section.append(heading);
      for (const command of commands) {
        const button = document.createElement("button");
        button.type = "button";
        button.tabIndex = -1;
        button.id = results.id + "-" + rows.length.toString();
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", "false");
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 20 20");
        icon.setAttribute("aria-hidden", "true");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", pathData);
        icon.append(path);
        const title = document.createElement("span");
        title.className = "command-title";
        const start = query ? command.title.toLocaleLowerCase().indexOf(query) : -1;
        if (start < 0) title.textContent = command.title;
        else {
          for (const [text, matched] of [[command.title.slice(0, start), false], [command.title.slice(start, start + query.length), true], [command.title.slice(start + query.length), false]] as const) {
            const chunk = document.createElement(matched ? "strong" : "span");
            chunk.textContent = text;
            title.append(chunk);
          }
        }
        button.append(icon, title);
        if (command.keys) {
          const keys = document.createElement("kbd");
          keys.textContent = command.keys;
          button.append(keys);
        }
        const row = { command, button };
        const index = rows.length;
        const live = () => rows[index] === row;
        button.onpointermove = () => { if (live()) highlight(index, false); };
        button.onmousedown = event => { event.preventDefault(); };
        button.onclick = () => { if (live()) choose(command); };
        rows.push(row);
        section.append(button);
      }
      results.append(section);
    }
    highlight(selectFirst && rows.length ? 0 : -1);
  };
  input.oninput = () => { showCommands(); };
  const navigate = (event: KeyboardEvent) => {
    if (event.isComposing || composing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Tab") {
      if (event.target === input && !event.shiftKey) {
        event.preventDefault(); results.focus();
      } else if (event.target === results) {
        event.preventDefault(); (event.shiftKey ? input : close).focus();
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[current];
      if (!event.repeat && row) choose(row.command);
    } else if (rows.length && !event.shiftKey) {
      let index: number | undefined;
      if (event.key === "ArrowDown") index = (current + 1) % rows.length;
      if (event.key === "ArrowUp") index = current < 0 ? rows.length - 1 : (current + rows.length - 1) % rows.length;
      if (event.target === results && event.key === "Home") index = 0;
      if (event.target === results && event.key === "End") index = rows.length - 1;
      if (index !== undefined) { event.preventDefault(); highlight(index); }
    }
  };
  input.onkeydown = navigate;
  results.onkeydown = navigate;
  close.addEventListener("keydown", event => {
    if (event.key === "Tab") {
      event.preventDefault();
      (event.shiftKey ? results : input).focus();
    }
  });
  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
  });
  for (const control of [input, results]) control.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.repeat || composing)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (event.key === "Enter") {
      handoffEnter = true;
    }
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) {
      handoffEnter = false;
    } else if (handoffEnter && !dialog.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => {
    if (event.key === "Enter") handoffEnter = false;
  }, true);
  dialog.oncancel = event => {
    if (composing) event.preventDefault();
  };
  close.onclick = () => {
    dialog.close();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    const command = selected;
    selected = undefined;
    const selection = restoreSelection;
    restoreSelection = undefined;
    rows = [];
    results.replaceChildren();
    highlight(-1);
    const run = command && entries().find(entry => entry.id === command)?.run;
    if (!run) restore();
    selection?.();
    if (run) run();
  };
  return () => {
    if (document.querySelector("dialog[open]")) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const origin = previous;
    restoreSelection = undefined;
    if (
      (origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement)
      && origin.selectionStart !== null
      && origin.selectionEnd !== null
    ) {
      const { value, selectionStart, selectionEnd, selectionDirection } = origin;
      // Native close can reset selection before the next dialog captures its opener.
      restoreSelection = () => {
        if (
          origin.isConnected
          && document.activeElement === origin
          && origin.value === value
          && !origin.closest("[inert], :disabled")
        ) {
          origin.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
        }
      };
    }
    selected = undefined;
    composing = false;
    input.value = "";
    showCommands();
    dialog.showModal();
    input.focus();
  };
}
