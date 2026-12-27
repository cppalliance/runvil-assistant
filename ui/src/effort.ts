function label(level: string) {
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
  reload: () => void;
} {
  let selector = "";
  let selected: string | null = null;
  let choices: string[] = [];
  function render() {
    picker.hidden = !selector || (!choices.length && !selected);
    const options = choices.map(level => new Option(label(level), level));
    if (selected && !choices.includes(selected)) {
      const stored = new Option(label(selected), selected);
      stored.disabled = true;
      options.push(stored);
    }
    picker.replaceChildren(new Option("Default", ""), ...options);
    picker.value = selected ?? "";
  }
  picker.onchange = () => { change(picker.value || null); };
  return {
    reload() {
      if (selector) inspect(selector);
    },
    show(model, effort, busy) {
      picker.disabled = busy;
      if (model === selector && effort === selected) return;
      if (selector !== model) {
        selector = model;
        choices = [];
        if (model) inspect(model);
      }
      selected = effort;
      render();
    },
    receive(model, levels) {
      if (model !== selector) return;
      choices = levels;
      render();
    },
  };
}
