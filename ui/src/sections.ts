// The two popovers form a single menu. Keep the submenu on screen when
// the sidebar covers a narrow window, including at increased zoom.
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
  const gap = 6;
  function position() {
    const anchor = trigger.getBoundingClientRect();
    const room = innerWidth - menu.offsetWidth - gap;
    const top = Math.min(anchor.bottom, innerHeight - menu.offsetHeight - gap);
    const left = Math.min(anchor.left, Math.max(gap, room - menu.offsetWidth));
    menu.style.left = left.toString() + "px";
    menu.style.top = top.toString() + "px";
    if (!sections.matches(":popover-open")) return;
    sections.style.left = (left + menu.offsetWidth).toString() + "px";
    sections.style.top = Math.min(top, innerHeight - sections.offsetHeight - gap).toString() + "px";
  }

  menu.ontoggle = () => {
    if (menu.matches(":popover-open")) {
      position();
      window.addEventListener("resize", position);
    } else window.removeEventListener("resize", position);
  };
  show.onpointerenter = event => {
    if (event.pointerType === "mouse") sections.showPopover();
  };
  show.onkeydown = event => {
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    sections.showPopover();
  };
  sections.ontoggle = () => {
    if (!sections.matches(":popover-open")) return;
    position();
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
