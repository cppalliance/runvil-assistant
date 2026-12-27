import { effortLabel } from "./effort";

type Choice = { model: string; level: string | null };

export function recentModels(
  menu: HTMLElement,
  supports: (model: string, level: string) => boolean,
  select: (model: string, level: string | null) => void,
): {
  used: (model: string, level: string | null) => void;
  open: (model: string, level: string | null, alternatives: string[]) => void;
} {
  const list = menu.querySelector("div");
  if (!list) throw new Error("Missing recent model list");
  let history: Choice[] = [];
  const available = ({ model, level }: Choice) => !level || supports(model, level);
  function row(choice: Choice, index: number) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    const key = document.createElement("kbd");
    key.textContent = String(index + 1);
    button.setAttribute("aria-keyshortcuts", key.textContent);
    const name = document.createElement("span");
    name.className = "recent-selector";
    name.textContent = choice.model;
    button.append(key, name);
    if (choice.level) {
      const detail = document.createElement("small");
      detail.textContent = effortLabel(choice.level);
      button.append(detail);
    }
    button.onclick = () => {
      menu.hidePopover();
      if (available(choice)) select(choice.model, choice.level);
    };
    return button;
  }
  menu.onkeydown = event => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Tab") {
      menu.hidePopover();
      return;
    }
    const items = Array.from(list.querySelectorAll("button"));
    if (/^[1-3]$/.test(event.key)) {
      event.preventDefault();
      if (!event.repeat) items[Number(event.key) - 1]?.click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = items.findIndex(item => item === document.activeElement);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      items[(index + delta + items.length) % items.length]?.focus();
    }
  };
  return {
    used(model, level) {
      history = history.filter(item => item.model !== model || item.level !== level);
      history.unshift({ model, level });
      history.length = Math.min(30, history.length);
    },
    open(model, level, alternatives) {
      const choices = history.filter(available).slice(0, 3);
      if (model && choices.length < 3 && available({ model, level }) &&
        !choices.some(item => item.model === model && item.level === level)) {
        choices.push({ model, level });
      }
      for (const selector of alternatives) {
        if (choices.length === 3) break;
        if (!selector || choices.some(item => item.model === selector)) continue;
        choices.push({ model: selector, level: null });
      }
      if (!choices.length) return;
      list.replaceChildren(...choices.map(row));
      menu.showPopover();
      list.querySelector("button")?.focus({ preventScroll: true });
    },
  };
}
