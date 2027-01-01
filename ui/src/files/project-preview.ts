// Scope: #project-preview hover/focus popover card, live chat status counts, pin button, and inline project-rename input.
// Excludes: Rename protocol transmission and warnings (project-controls.ts) and sidebar folder lists (projects.ts).
import type { ProjectPin } from "./projects";

type Chat = { project: string | null; button: HTMLButtonElement };

function summary(project: string, chats: Chat[]) {
  let count = 0;
  let waiting = 0;
  let unread = 0;
  let active = 0;
  // Membership survives pinning, pagination and a collapsed folder.
  for (const chat of chats) {
    if (chat.project !== project || !chat.button.isConnected) continue;
    count++;
    const state = chat.button.classList;
    if (state.contains("waiting")) waiting++;
    else if (state.contains("running")) active++;
    if (state.contains("unread")) unread++;
  }
  const parts = [count.toLocaleString() + (count === 1 ? "\u00a0chat" : "\u00a0chats")];
  if (waiting) parts.push(waiting.toLocaleString() + "\u00a0waiting");
  if (unread) parts.push(unread.toLocaleString() + "\u00a0unread");
  if (active) parts.push(active.toLocaleString() + "\u00a0active");
  return parts.join(" · ");
}

// One preview for the whole sidebar. Only count chats for an open card.
export function projectPreview(
  card: HTMLElement,
  chats: () => Chat[],
  rename: (id: string, label: string) => void,
): {
  track: (button: HTMLButtonElement, id: string, pin: ProjectPin) => { rename: () => void };
  refresh: () => void;
} {
  const name = card.querySelector<HTMLButtonElement>(".rename-project");
  const pinButton = card.querySelector<HTMLButtonElement>(".pin-project");
  const input = card.querySelector("input");
  const status = card.querySelector("span");
  if (!name || !pinButton || !input || !status) throw new Error("Missing project summary");
  let current: { button: HTMLButtonElement; id: string; pin: ProjectPin } | undefined;
  let timer: number | undefined;

  const close = () => {
    clearTimeout(timer);
    if (card.matches(":popover-open")) card.hidePopover();
  };

  pinButton.onclick = () => {
    const pin = current?.pin;
    close();
    pin?.toggle();
  };

  const finish = (save: boolean) => {
    if (!current || input.hidden) return;
    const id = current.id;
    const next = input.value.trim();
    input.hidden = true;
    name.hidden = false;
    if (save && next && next !== name.textContent) rename(id, next);
  };

  const editName = () => {
    clearTimeout(timer);
    input.value = name.textContent;
    name.hidden = true;
    input.hidden = false;
    input.focus({ preventScroll: true });
    input.select();
  };
  name.onclick = editName;

  input.onblur = () => {
    finish(true);
  };

  input.onkeydown = event => {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === "Enter");
    name.focus();
  };

  card.onbeforetoggle = event => {
    if (event.newState !== "closed") return;
    finish(true);
    current?.button.removeAttribute("aria-describedby");
    current = undefined;
  };

  const refresh = () => {
    if (!current) return;
    const { button, id } = current;
    if (!button.checkVisibility()) {
      close();
      return;
    }
    const label = button.textContent.trim();
    if (name.textContent !== label) name.textContent = label;
    const text = summary(id, chats());
    if (status.textContent === text) return;
    status.textContent = text;
    const row = button.parentElement?.getBoundingClientRect() ?? button.getBoundingClientRect();
    const right = innerWidth - card.offsetWidth - 8;
    const bottom = innerHeight - card.offsetHeight - 8;
    const beside = row.right + 3 <= right;
    const top = beside
      ? row.top + 1
      : row.bottom + 3 <= bottom
        ? row.bottom + 3
        : row.top - card.offsetHeight - 3;
    card.style.left = Math.max(8, Math.min(beside ? row.right + 3 : row.left, right)).toString() + "px";
    card.style.top = Math.max(8, Math.min(top, bottom)).toString() + "px";
  };

  const leave = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!card.matches(":focus-within")) close();
    }, 150);
  };

  card.onpointerenter = () => {
    clearTimeout(timer);
  };
  card.onpointerleave = leave;

  // Focusing and selecting a long name can scroll the input itself.
  const outside = (event: Event) => {
    if (event.target instanceof Node && !card.contains(event.target)) close();
  };
  document.addEventListener("scroll", outside, true);
  document.addEventListener("wheel", outside, { passive: true });
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  document.addEventListener("pointerdown", outside, true);
  card.addEventListener("focusout", event => {
    if (event.relatedTarget instanceof Node && !card.contains(event.relatedTarget)) close();
  });

  const track = (button: HTMLButtonElement, id: string, pin: ProjectPin) => {
    const show = () => {
      clearTimeout(timer);
      if (current?.button === button || !button.checkVisibility()) return;
      close();
      if (document.querySelector("dialog[open], :popover-open")) return;
      current = { button, id, pin };
      pinButton.classList.toggle("pinned", pin.pinned());
      pinButton.title = pin.pinned() ? "Unpin project" : "Pin project";
      pinButton.setAttribute("aria-label", pinButton.title);
      status.textContent = "";
      button.setAttribute("aria-describedby", card.id);
      card.showPopover();
      refresh();
    };
    button.onpointerenter = event => {
      if (event.pointerType === "touch" || event.buttons) return;
      clearTimeout(timer);
      timer = window.setTimeout(show, 240);
    };
    button.onpointerleave = leave;
    button.onfocus = () => {
      if (button.matches(":focus-visible")) show();
    };
    button.onblur = event => {
      if (!(event.relatedTarget instanceof Node && card.contains(event.relatedTarget))) close();
    };
    button.setAttribute("aria-keyshortcuts", "ArrowRight");
    button.onkeydown = event => {
      if (event.key !== "ArrowRight" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      show();
      if (current?.button === button) {
        event.preventDefault();
        name.focus();
      }
    };
    button.addEventListener("click", close);
    return {
      rename() {
        if (!button.isConnected || !button.checkVisibility() || button.closest("[hidden], [inert]")) return;
        show();
        if (current?.button === button && current.id === id && card.matches(":popover-open")) editName();
      },
    };
  };
  return { track, refresh };
}
