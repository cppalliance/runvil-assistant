// Scope: Reasoning-effort label formatting, capability cache, and the #effort selector state machine.
// Excludes: Model selection coordination (model-controls.ts) and recent-model menu presentation (recent-models.ts).
export function effortLabel(level: string): string {
  if (level === "xhigh") return "Extra high";
  return level.charAt(0).toUpperCase() + level.slice(1);
}

// Inspect on selection changes and catalog reloads. Defaults are represented by
// an omitted override, even when an advertised level has a similar name.
export function effortPicker(
  picker: HTMLSelectElement,
  inspect: (model: string) => boolean,
  change: (level: string | null) => void,
): {
  show: (model: string, effort: string | null, busy: boolean) => void;
  receive: (model: string, levels: string[]) => void;
  supports: (model: string, level: string) => boolean;
  problem: (model: string, level: string | null) => string;
  reload: () => void;
  clear: () => void;
} {
  // Recheck supported levels against the app's catalog on reconnect.
  // An empty reply can also mean a timed-out lookup.
  const known = new Map<string, string[]>();
  let selector = "";
  let selected: string | null = null;
  let inspecting: string | undefined;

  function supports(model: string, level: string) {
    return known.get(model)?.includes(level) ?? false;
  }

  function checkSelection() {
    inspecting = selector && !known.has(selector) ? selector : undefined;
    if (inspecting && !inspect(inspecting)) inspecting = undefined;
  }

  function render() {
    const choices = known.get(selector) ?? [];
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

  function clear() {
    inspecting = undefined;
    known.clear();
    render();
  }

  picker.onchange = () => {
    change(picker.value || null);
  };

  return {
    supports,
    problem(model, level) {
      if (level === null || supports(model, level)) return "";
      return model === inspecting
        ? "Checking reasoning effort…"
        : "Choose an available reasoning effort or Default.";
    },
    clear,
    reload() {
      clear();
      checkSelection();
    },
    show(model, effort, busy) {
      picker.disabled = busy;
      if (model === selector && effort === selected) return;
      if (selector !== model) {
        selector = model;
        checkSelection();
      }
      selected = effort;
      render();
    },
    receive(model, levels) {
      if (model !== inspecting) return;
      inspecting = undefined;
      if (levels.length) {
        if (known.size >= 32) {
          const first = known.keys().next();
          if (!first.done) known.delete(first.value);
        }
        known.set(model, levels);
      } else {
        known.delete(model);
      }
      render();
    },
  };
}
