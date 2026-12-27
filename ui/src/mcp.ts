import { menuNavigation } from "./menus";

// Opening the menu lists configured names only. The chat owns the choice
// and decides when to consume it for the next turn.
export function mcpPicker(
  select: (name: string | null) => void,
  load: (id: string) => boolean,
): {
  sync: (selected: string | null, available: boolean) => void;
  receive: (id: string, servers: string[] | null) => void;
  close: () => void;
} {
  const trigger = document.querySelector<HTMLButtonElement>("#mcp");
  const menu = document.getElementById("mcp-menu");
  const status = menu?.querySelector("p[role=status]");
  const list = menu?.querySelector("div");
  const chip = document.getElementById("mcp-selected");
  const name = document.getElementById("mcp-name");
  const remove = document.querySelector<HTMLButtonElement>("#remove-mcp");
  const prompt = document.getElementById("prompt");
  if (!trigger || !menu || !status || !list || !chip || !name || !remove || !prompt) {
    throw new Error("Missing MCP controls");
  }

  let selected: string | null = null;
  let pending: string | undefined;
  const close = () => {
    if (menu.matches(":popover-open")) menu.hidePopover();
  };
  const choose = (server: string | null) => {
    if (trigger.disabled) return;
    close();
    select(server);
    prompt.focus();
  };
  remove.onclick = () => { choose(null); };

  const receive = (id: string, servers: string[] | null) => {
    if (id !== pending) return;
    pending = undefined;
    if (!servers?.length) {
      status.textContent = servers ? "No MCP servers configured" : "MCP servers unavailable";
      return;
    }
    status.textContent = "";
    const items = servers.map(server => {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "menuitemradio";
      button.ariaChecked = String(server === selected);
      button.ariaLabel = button.textContent = server;
      button.onclick = () => {
        if (menu.matches(":popover-open") && list.contains(button)) choose(server);
      };
      return button;
    });
    list.append(...items);
    menuNavigation(menu, items);
    const current = items.find(item => item.ariaChecked === "true");
    (current ?? items[0])?.focus();
  };

  menu.onbeforetoggle = event => {
    // Invalidate any answer for a previous opening, including another chat.
    pending = undefined;
    if (event.newState === "closed") return;
    list.replaceChildren();
    menuNavigation(menu, []);
    if (trigger.disabled) {
      event.preventDefault();
      return;
    }
    status.textContent = "Loading MCP servers…";
    const id = crypto.randomUUID();
    pending = id;
    if (!load(id)) receive(id, null);
  };

  return {
    sync(server, available) {
      if (!available || selected !== server) close();
      trigger.disabled = remove.disabled = !available;
      if (selected === server) return;
      selected = server;
      chip.hidden = server === null;
      name.title = name.textContent = server ?? "";
    },
    receive,
    close,
  };
}
