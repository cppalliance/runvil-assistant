export function renameDialog(dialog: HTMLDialogElement): (initial: string, save: (name: string) => void) => void {
  const form = dialog.querySelector("form");
  const title = dialog.querySelector("input");
  const cancel = dialog.querySelector<HTMLButtonElement>('button[type="button"]');
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!form || !title || !cancel || !submit) throw new Error("Missing rename controls");
  let commit: ((name: string) => void) | undefined;
  cancel.onclick = () => { dialog.close(); };
  dialog.onclose = () => { commit = undefined; };
  title.oninput = () => { submit.disabled = !title.value.trim(); };
  form.onsubmit = event => {
    event.preventDefault();
    const name = title.value.trim();
    if (!name) return;
    commit?.(name);
    dialog.close();
  };
  return (initial, save) => {
    commit = save;
    title.value = initial;
    submit.disabled = false;
    dialog.showModal();
    title.select();
  };
}

export function sidebarRow(button: HTMLButtonElement, rename: () => void): HTMLLIElement {
  const row = document.createElement("li");
  const options = document.createElement("button");
  options.type = "button";
  options.className = "options";
  options.setAttribute("aria-label", "Chat options");
  options.setAttribute("aria-haspopup", "menu");
  options.textContent = "•••";
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Chat options");
  options.popoverTargetElement = menu;
  const edit = document.createElement("button");
  edit.type = "button";
  edit.setAttribute("role", "menuitem");
  edit.setAttribute("aria-keyshortcuts", "Control+Alt+R");
  edit.textContent = "Rename";
  edit.onclick = () => {
    menu.hidePopover();
    rename();
  };
  menu.append(edit);
  menu.ontoggle = () => {
    if (!menu.matches(":popover-open")) return;
    const anchor = options.getBoundingClientRect();
    menu.style.left = Math.min(anchor.left, innerWidth - menu.offsetWidth - 8).toString() + "px";
    menu.style.top = Math.min(anchor.bottom, innerHeight - menu.offsetHeight - 8).toString() + "px";
    edit.focus({ preventScroll: true });
  };
  button.oncontextmenu = event => {
    event.preventDefault();
    options.focus();
    menu.showPopover();
  };
  button.classList.add("chat");
  row.append(button, options, menu);
  return row;
}
