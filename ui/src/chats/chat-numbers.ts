// Use the same rows for the Alt hints and navigation, even when the
// sidebar itself is closed. Folded groups and paginated rows don't count.
function targets(sidebar: HTMLElement) {
  const buttons: HTMLButtonElement[] = [];
  for (const button of sidebar.querySelectorAll<HTMLButtonElement>(".chat")) {
    const hidden = button.closest("[hidden]");
    if (hidden && hidden !== sidebar) continue;
    buttons.push(button);
    if (buttons.length === 9) break;
  }
  return buttons;
}

export function chatNumbers(sidebar: HTMLElement): void {
  let delay: number | undefined;
  const hints: HTMLElement[] = [];
  const blocked = () => document.querySelector("dialog[open], :popover-open");
  function hide() {
    clearTimeout(delay);
    for (const hint of hints) hint.remove();
    hints.length = 0;
  }
  function show() {
    if (sidebar.hidden || blocked()) return;
    targets(sidebar).forEach((button, index) => {
      const hint = document.createElement("kbd");
      hint.setAttribute("aria-hidden", "true");
      hint.textContent = "Alt+" + String(index + 1);
      button.after(hint);
      hints.push(hint);
    });
  }

  document.addEventListener("keydown", event => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing
      || event.defaultPrevented || event.getModifierState("AltGraph") || blocked()) {
      hide();
      return;
    }
    if (event.key === "Alt") {
      if (!event.repeat) {
        hide();
        delay = window.setTimeout(show, 500);
      }
      return;
    }
    // Leave Alt+numpad character entry to Windows.
    if (!/^Digit[1-9]$/.test(event.code)) {
      hide();
      return;
    }
    const button = targets(sidebar)[Number(event.code.slice(-1)) - 1];
    if (!button) return;
    event.preventDefault();
    if (!event.repeat) button.click();
  });
  document.addEventListener("keyup", event => { if (!event.altKey || event.key === "Alt") hide(); }, true);
  document.addEventListener("pointerdown", hide, true);
  window.addEventListener("blur", hide);
}
