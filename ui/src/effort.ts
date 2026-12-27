export function effortLabel(level: string): string {
  if (level === "xhigh") return "Extra high";
  return level.charAt(0).toUpperCase() + level.slice(1);
}

// Inspect on selection changes and catalog reloads. Defaults are represented by
// an omitted override, even when an advertised level has a similar name.
export function effortPicker(
  picker: HTMLSelectElement,
  inspect: (model: string) => void,
  change: (level: string | null) => void,
): {
  show: (model: string, effort: string | null, busy: boolean) => void;
  receive: (model: string, levels: string[]) => void;
  supports: (model: string, level: string) => boolean;
  reload: () => void;
  clear: () => void;
} {
  // A deployment profile belongs to one server connection. Keep only
  // confirmed choices. An empty reply can also mean a timed-out lookup.
  const known = new Map<string, string[]>();
  let selector = "";
  let selected: string | null = null;
  let choices: string[] = [];
  function render() {
    picker.hidden = !selector || (!choices.length && !selected);
    const options = choices.map(level => new Option(effortLabel(level), level));
    if (selected && !choices.includes(selected)) {
      const stored = new Option(effortLabel(selected), selected);
      stored.disabled = true;
      options.push(stored);
    }
    picker.replaceChildren(new Option("Default", ""), ...options);
    picker.value = selected ?? "";
  }
  picker.onchange = () => { change(picker.value || null); };
  return {
    supports: (model, level) => known.get(model)?.includes(level) ?? false,
    clear() {
      known.clear();
    },
    reload() {
      known.clear();
      if (selector) inspect(selector);
    },
    show(model, effort, busy) {
      picker.disabled = busy;
      if (model === selector && effort === selected) return;
      if (selector !== model) {
        selector = model;
        choices = known.get(model) ?? [];
        if (model && !choices.length) inspect(model);
      }
      selected = effort;
      render();
    },
    receive(model, levels) {
      if (model !== selector) return;
      if (levels.length) {
        if (known.size >= 32) {
          const first = known.keys().next();
          if (!first.done) known.delete(first.value);
        }
        known.set(model, levels);
      }
      choices = levels;
      render();
    },
  };
}
