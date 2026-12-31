// Scope: #plugin-browser modal dialog for inspecting installed plugin catalogs and toggling composer plugin selection.
// Excludes: Compact #plugin-menu popover (plugin-picker.ts) and per-chat plugin draft state (composer/composer-files.ts, chats/chat.ts).
import { element } from "../shell/element";
import type { Command, Event, InstalledPlugin, PluginDetails } from "../protocol";

type Inspection = Extract<Command, { kind: "inspectPlugin" | "cancelPluginInspection" }>;
type DetailsReply = Extract<Event, { kind: "pluginDetails" }>;

// This view reads installed catalogs. The existing composer owns every choice.
export function pluginBrowser(
  select: (plugins: string[] | null) => void,
  transmit: (command: Inspection) => boolean,
): {
  configure: (plugins: InstalledPlugin[]) => void;
  sync: (plugins: string[] | null, online: boolean, writable: boolean) => void;
  receive: (event: DetailsReply) => void;
  close: () => void;
} {
  const trigger = element("browse-plugins", HTMLButtonElement);
  const dialog = element("plugin-browser", HTMLDialogElement);
  const list = element("installed-plugin-list", HTMLElement);
  const empty = element("plugin-browser-empty", HTMLElement);
  const details = element("plugin-details", HTMLElement);
  const name = element("plugin-detail-name", HTMLElement);
  const version = element("plugin-detail-version", HTMLElement);
  const enabled = element("plugin-browser-enabled", HTMLInputElement);
  const all = element("plugin-browser-all", HTMLButtonElement);
  const none = element("plugin-browser-none", HTMLButtonElement);
  const selection = element("plugin-browser-selection", HTMLElement);
  const status = element("plugin-browser-status", HTMLElement);
  const retry = element("plugin-browser-retry", HTMLButtonElement);
  const packs = element("plugin-detail-packs", HTMLElement);

  let catalog: InstalledPlugin[] = [];
  let selected: string[] | null = null;
  let online = false;
  let writable = false;
  let inspected: string | undefined;
  let pending: { id: string; name: string } | undefined;
  let previous: HTMLElement | undefined;

  const chosen = () => selected ?? catalog.map(plugin => plugin.name);
  const canChoose = () => dialog.open && online && writable;

  function syncSelection() {
    const disabled = !online || !writable;
    all.disabled = disabled;
    none.disabled = disabled;
    enabled.disabled = disabled;
    all.setAttribute("aria-pressed", String(selected === null));
    none.setAttribute("aria-pressed", String(selected?.length === 0));
    enabled.checked = inspected !== undefined && chosen().includes(inspected);
    selection.textContent =
      selected === null
        ? "All installed plugins selected"
        : selected.length
          ? selected.length.toString() + " selected"
          : "No plugins selected";
  }

  function cancel() {
    const request = pending;
    pending = undefined;
    if (request) transmit({ kind: "cancelPluginInspection", id: request.id });
  }

  function close(restore = false) {
    cancel();
    inspected = undefined;
    if (dialog.open) dialog.close();
    trigger.setAttribute("aria-expanded", "false");
    if (
      restore &&
      previous?.isConnected &&
      previous.checkVisibility() &&
      !previous.closest("[inert], :disabled")
    ) {
      previous.focus({ preventScroll: true });
    }
    previous = undefined;
  }

  function failed(error: "notFound" | "unavailable" | "tooLarge") {
    status.textContent =
      error === "notFound"
        ? "This plugin is no longer installed."
        : error === "tooLarge"
          ? "This plugin’s installed catalog is too large to display."
          : "Couldn’t load plugin details. Try again.";
    retry.hidden = error !== "unavailable";
  }

  function inspect(plugin: InstalledPlugin) {
    if (!dialog.open || !online || !catalog.some(item => item.name === plugin.name)) return;
    cancel();
    inspected = plugin.name;
    name.textContent = plugin.name;
    version.textContent = plugin.version;
    empty.hidden = true;
    details.hidden = false;
    packs.replaceChildren();
    status.textContent = "Loading plugin details…";
    retry.hidden = true;
    for (const button of list.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.value === inspected));
    }
    syncSelection();
    const id = crypto.randomUUID();
    pending = { id, name: plugin.name };
    if (!transmit({ kind: "inspectPlugin", id, name: plugin.name })) {
      pending = undefined;
      failed("unavailable");
    }
  }

  function text(tag: "h4" | "p" | "strong" | "code", value: string) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  }

  function show(plugin: PluginDetails) {
    version.textContent = plugin.version;
    status.textContent = plugin.packs.length ? "" : "No packs listed in installed catalog.";
    packs.replaceChildren(
      ...plugin.packs.map(pack => {
        const section = document.createElement("section");
        section.className = "plugin-pack";
        section.append(text("h4", pack.name), text("p", pack.description));
        if (!pack.tools.length) {
          section.append(text("p", "No tools listed in installed catalog."));
        } else {
          const tools = document.createElement("ul");
          tools.append(
            ...pack.tools.map(tool => {
              const row = document.createElement("li");
              row.append(text("strong", tool.title || tool.name));
              if (tool.title) row.append(text("code", tool.name));
              row.append(text("p", tool.description));
              return row;
            }),
          );
          section.append(tools);
        }
        return section;
      }),
    );
  }

  trigger.onclick = () => {
    if (!online || document.querySelector("dialog[open]")) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    inspected = undefined;
    details.hidden = true;
    empty.hidden = false;
    empty.textContent = catalog.length
      ? "Choose a plugin to inspect its installed catalog."
      : "No plugins installed.";
    list.replaceChildren(
      ...catalog.map(plugin => {
        const row = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.value = plugin.name;
        button.setAttribute("aria-label", plugin.name);
        button.setAttribute("aria-pressed", "false");
        const label = document.createElement("bdi");
        label.textContent = plugin.name;
        const labelVersion = document.createElement("small");
        labelVersion.textContent = plugin.version;
        button.append(label, labelVersion);
        button.onclick = () => {
          inspect(plugin);
        };
        row.append(button);
        return row;
      }),
    );
    syncSelection();
    dialog.showModal();
    trigger.setAttribute("aria-expanded", "true");
    (list.querySelector("button") ?? element("close-plugin-browser", HTMLButtonElement)).focus();
  };

  enabled.onchange = () => {
    if (!canChoose() || inspected === undefined) return;
    const next = new Set(chosen());
    if (enabled.checked) {
      next.add(inspected);
    } else {
      next.delete(inspected);
    }
    select([...next]);
  };

  all.onclick = () => {
    if (canChoose()) select(null);
  };
  none.onclick = () => {
    if (canChoose()) select([]);
  };
  retry.onclick = () => {
    const plugin = catalog.find(item => item.name === inspected);
    if (plugin && !retry.hidden) inspect(plugin);
  };
  element("close-plugin-browser", HTMLButtonElement).onclick = () => {
    close(true);
  };
  dialog.oncancel = event => {
    event.preventDefault();
    close(true);
  };
  dialog.onclose = () => {
    if (!dialog.open) close();
  };

  return {
    close,
    configure(plugins) {
      close();
      catalog = plugins;
    },
    sync(plugins, connected, editable) {
      online = connected;
      writable = editable;
      selected = plugins;
      trigger.disabled = !online;
      if (!online) close();
      syncSelection();
    },
    receive(event) {
      if (
        !dialog.open ||
        !pending ||
        event.id !== pending.id ||
        event.name !== pending.name ||
        (event.result.kind === "ready" && event.result.plugin.name !== pending.name)
      ) {
        return;
      }
      pending = undefined;
      if (event.result.kind === "ready") {
        show(event.result.plugin);
      } else {
        failed(event.result.error);
      }
    },
  };
}
