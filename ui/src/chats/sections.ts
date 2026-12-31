export function collapsible(heading: HTMLButtonElement, list: HTMLElement, onChange: () => void): () => void {
  heading.onclick = () => {
    list.hidden = !list.hidden;
    heading.setAttribute("aria-expanded", String(!list.hidden));
    onChange();
  };
  return () => { if (list.hidden) heading.click(); };
}

// The two popovers form a single keyboard-navigable menu.
export function sidebarOptions(
  trigger: HTMLButtonElement,
  menu: HTMLElement,
  sections: HTMLElement,
  onChange: () => void,
): void {
  const show = menu.querySelector<HTMLButtonElement>('[role="menuitem"]');
  if (!show) throw new Error("Missing Show sections");
  const items = Array.from(sections.querySelectorAll("button"));
  show.autofocus = true;
  if (items[0]) items[0].autofocus = true;
  show.onpointerenter = event => {
    if (event.pointerType === "mouse") sections.showPopover();
  };
  show.onkeydown = event => {
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    sections.showPopover();
  };
  sections.onkeydown = event => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      sections.hidePopover();
      show.focus();
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const index = items.findIndex(item => item === document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    items[(index + delta + items.length) % items.length]?.focus();
  };
  const bindings = items.map(item => {
    const target = document.getElementById(item.getAttribute("aria-controls") ?? "");
    if (!target) throw new Error("Missing sidebar section");
    item.onclick = () => {
      target.hidden = !target.hidden;
      onChange();
      menu.hidePopover();
      trigger.focus();
    };
    return { item, target };
  });
  sections.onbeforetoggle = () => {
    for (const { item, target } of bindings) {
      item.setAttribute("aria-checked", String(!target.hidden));
    }
  };
}
