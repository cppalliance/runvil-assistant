// Scope: Per-turn #mcp-menu server popover, loading status disclosure, and #mcp-selected chip.
// Excludes: Per-chat MCP draft ownership (composer/composer-files.ts, chats/chat.ts) and display-label escaping (turns/tool-labels.ts).
import { menuNavigation } from "../shell/menus";
import type { McpServer } from "../protocol";
import { toolLabel } from "../turns/tool-labels";

// Opening the menu checks local configuration only. The chat owns the choice
// and decides when to consume it for the next turn.
export function mcpPicker(
  select: (name: string | null) => void,
  load: (id: string) => boolean,
): {
  sync: (selected: string | null, available: boolean) => void;
  receive: (id: string, servers: McpServer[] | null) => void;
  close: () => void;
} {
  const trigger = document.querySelector<HTMLButtonElement>("#mcp");
  const menu = document.getElementById("mcp-menu");
  const explanation = document.getElementById("mcp-explanation");
  const status = menu?.querySelector("p[role=status]");
  const list = menu?.querySelector("div");
  const chip = document.getElementById("mcp-selected");
  const name = document.getElementById("mcp-name");
  const remove = document.querySelector<HTMLButtonElement>("#remove-mcp");
  const prompt = document.getElementById("prompt");
  if (!trigger || !menu || !explanation || !status || !list || !chip || !name || !remove || !prompt) {
    throw new Error("Missing MCP controls");
  }

  let selected: string | null = null;
  let pending: string | undefined;
  status.id = "mcp-status";

  const showStatus = (message: string, empty = false) => {
    status.textContent = message;
    // Keep the sending disclosure if the draft already has a server.
    explanation.hidden = empty && selected === null;
    menu.setAttribute("aria-describedby", explanation.hidden ? status.id : explanation.id);
  };

  const close = () => {
    if (menu.matches(":popover-open")) menu.hidePopover();
  };

  const choose = (server: string | null) => {
    if (trigger.disabled) return;
    close();
    select(server);
    prompt.focus();
  };

  remove.onclick = () => {
    choose(null);
  };

  const receive = (id: string, servers: McpServer[] | null) => {
    if (id !== pending) return;
    pending = undefined;
    if (!servers?.length) {
      // Disabled servers are omitted from the local listing.
      showStatus(
        servers
          ? "No MCP servers available. Add or enable one in Runvil."
          : "Unable to load MCP status",
        true,
      );
      return;
    }
    const items = servers.map(({ name: server, configurationError }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "menuitemradio";
      button.ariaChecked = String(server === selected);
      const label = toolLabel(server);
      button.textContent = label;
      button.ariaLabel = label;
      if (configurationError) {
        button.disabled = true;
        const hint = document.createElement("small");
        hint.textContent = "Check settings in Runvil";
        button.ariaDescription = hint.textContent;
        button.append(hint);
        return button;
      }
      button.onclick = () => {
        if (!button.disabled && menu.matches(":popover-open") && list.contains(button)) {
          choose(server);
        }
      };
      return button;
    });
    list.append(...items);
    const enabled = items.filter(item => !item.disabled);
    showStatus(enabled.length ? "" : "No MCP servers available", !enabled.length);
    menuNavigation(menu, enabled);
    const current = enabled.find(item => item.ariaChecked === "true");
    (current ?? enabled[0] ?? menu).focus();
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
    showStatus("Loading MCP servers…");
    const id = crypto.randomUUID();
    pending = id;
    if (!load(id)) receive(id, null);
  };

  return {
    sync(server, available) {
      if (!available || selected !== server) close();
      trigger.disabled = !available;
      remove.disabled = !available;
      if (selected === server) return;
      selected = server;
      chip.hidden = server === null;
      const label = toolLabel(server ?? "");
      name.title = label;
      name.textContent = label;
    },
    receive,
    close,
  };
}
