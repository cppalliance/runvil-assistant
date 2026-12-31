// Scope: Composer #plugin-menu popover for toggling active-chat plugin offers and flagging missing installs.
// Excludes: Full #plugin-browser catalog inspector (plugin-browser.ts), per-chat plugin state (composer/composer-files.ts), and label escaping (turns/tool-labels.ts).
import { element } from "../shell/element";
import type { InstalledPlugin } from "../protocol";
import { toolLabel } from "../turns/tool-labels";

// Choices determine offers for future input, never approval grants.
export function pluginPicker(select: (plugins: string[] | null) => void): {
  configure: (plugins: InstalledPlugin[]) => void;
  sync: (plugins: string[] | null, available: boolean) => void;
  close: () => void;
} {
  const trigger = element("plugins", HTMLButtonElement);
  const menu = element("plugin-menu", HTMLElement);
  const list = element("plugin-list", HTMLElement);
  const status = element("plugin-status", HTMLElement);
  const defaults = element("plugins-default", HTMLButtonElement);
  const none = element("plugins-none", HTMLButtonElement);

  let catalog: InstalledPlugin[] = [];
  let selected: string[] | null = null;

  const close = () => {
    if (menu.matches(":popover-open")) menu.hidePopover();
  };
  const chosen = () => selected ?? catalog.map(plugin => plugin.name);

  function render() {
    const names = new Set(chosen());
    const missing = [...names].filter(name => !catalog.some(plugin => plugin.name === name));
    const entries = [...catalog, ...missing.map(name => ({ name, version: "" }))];
    const focused =
      document.activeElement instanceof HTMLInputElement
        ? document.activeElement.value
        : undefined;
    list.replaceChildren(
      ...entries.map(plugin => {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = plugin.name;
        checkbox.checked = names.has(plugin.name);
        const name = document.createElement("bdi");
        name.textContent = toolLabel(plugin.name);
        const version = document.createElement("small");
        version.textContent = missing.includes(plugin.name) ? "Not installed" : plugin.version;
        checkbox.onchange = () => {
          if (trigger.disabled || !menu.matches(":popover-open")) return;
          const next = new Set(chosen());
          if (checkbox.checked) {
            next.add(plugin.name);
          } else {
            next.delete(plugin.name);
          }
          select([...next]);
        };
        label.append(checkbox, name, version);
        return label;
      }),
    );
    if (focused !== undefined && menu.matches(":popover-open")) {
      Array.from(list.querySelectorAll("input"))
        .find(input => input.value === focused)
        ?.focus({ preventScroll: true });
    }
    defaults.setAttribute("aria-pressed", String(selected === null));
    none.setAttribute("aria-pressed", String(selected?.length === 0));
    status.textContent = missing.length
      ? "Some selected plugins are no longer installed. Uncheck them or choose All installed."
      : catalog.length
        ? ""
        : "No plugins installed.";
    status.hidden = !status.textContent;
    trigger.textContent =
      selected === null
        ? "Plugins · All"
        : selected.length
          ? "Plugins · " + selected.length.toString()
          : "Plugins · None";
  }

  defaults.onclick = () => {
    if (!trigger.disabled) select(null);
  };
  none.onclick = () => {
    if (!trigger.disabled) select([]);
  };
  menu.onbeforetoggle = event => {
    if (event.newState === "closed") return;
    if (trigger.disabled) {
      event.preventDefault();
    } else {
      render();
    }
  };
  menu.ontoggle = event => {
    if (event.newState === "open") {
      (list.querySelector("input") ?? defaults).focus({ preventScroll: true });
    }
  };

  return {
    close,
    configure(plugins) {
      close();
      catalog = plugins;
      render();
    },
    sync(plugins, available) {
      if (!available) close();
      trigger.disabled = !available;
      defaults.disabled = !available;
      none.disabled = !available;
      const changed = selected !== plugins;
      selected = plugins;
      if (changed) render();
    },
  };
}
