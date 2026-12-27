type Chat = { project: string | null; button: HTMLButtonElement };

function summary(project: string, chats: Chat[]) {
  let count = 0, waiting = 0, unread = 0, active = 0;
  // Membership survives pinning, pagination and a collapsed folder.
  for (const chat of chats) {
    if (chat.project !== project) continue;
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
export function projectPreview(card: HTMLElement, chats: () => Chat[]): {
  track: (button: HTMLButtonElement, id: string) => void;
  refresh: () => void;
} {
  const name = card.querySelector("strong");
  const status = card.querySelector("span");
  if (!name || !status) throw new Error("Missing project summary");
  let current: { button: HTMLButtonElement; id: string } | undefined;
  let timer: number | undefined;

  const close = () => {
    clearTimeout(timer);
    if (card.matches(":popover-open")) card.hidePopover();
  };
  card.onbeforetoggle = event => {
    if (event.newState !== "closed") return;
    current?.button.removeAttribute("aria-describedby");
    current = undefined;
  };
  const refresh = () => {
    if (!current) return;
    const { button, id } = current;
    if (!button.checkVisibility()) { close(); return; }
    const text = summary(id, chats());
    if (status.textContent === text) return;
    status.textContent = text;
    const row = button.parentElement?.getBoundingClientRect() ?? button.getBoundingClientRect();
    const right = innerWidth - card.offsetWidth - 8;
    const bottom = innerHeight - card.offsetHeight - 8;
    const beside = row.right + 3 <= right;
    const top = beside ? row.top + 1 : row.bottom + 3 <= bottom ? row.bottom + 3 : row.top - card.offsetHeight - 3;
    card.style.left = Math.max(8, Math.min(beside ? row.right + 3 : row.left, right)).toString() + "px";
    card.style.top = Math.max(8, Math.min(top, bottom)).toString() + "px";
  };
  const leave = () => {
    clearTimeout(timer);
    timer = window.setTimeout(close, 150);
  };
  card.onpointerenter = () => { clearTimeout(timer); };
  card.onpointerleave = leave;
  document.addEventListener("scroll", close, true);
  document.addEventListener("wheel", close, { passive: true });
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  document.addEventListener("pointerdown", close, true);

  const track = (button: HTMLButtonElement, id: string) => {
    const show = () => {
      clearTimeout(timer);
      if (current?.button === button || !button.checkVisibility()) return;
      close();
      if (document.querySelector("dialog[open], :popover-open")) return;
      current = { button, id };
      name.textContent = button.textContent.trim();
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
    button.onfocus = () => { if (button.matches(":focus-visible")) show(); };
    button.onblur = close;
    button.addEventListener("click", close);
  };
  return { track, refresh };
}
