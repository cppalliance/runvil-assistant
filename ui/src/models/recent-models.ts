// Scope: Recent model/effort history, the #recent-models quick-switch menu, and /model inline command completion.
// Excludes: Active-chat model assignment (model-controls.ts), effort capability lookups (effort.ts), and shared trigger popover mechanics (composer/composer-menu.ts).
import { effortLabel } from "./effort";
import { composerMenu } from "../composer/composer-menu";

type Choice = { model: string; level: string | null };
type Settings = Choice & { alternatives: string[] };

function label({ level }: Choice) {
  return level ? effortLabel(level) : "";
}

function row(choice: Choice, key?: number) {
  const button = document.createElement("button");
  button.type = "button";
  if (key) {
    const hint = document.createElement("kbd");
    hint.textContent = String(key);
    button.setAttribute("aria-keyshortcuts", hint.textContent);
    button.append(hint);
  }
  const name = document.createElement("span");
  name.className = "recent-selector";
  name.textContent = choice.model;
  button.append(name);
  if (choice.level) {
    const detail = document.createElement("small");
    detail.textContent = label(choice);
    button.append(detail);
  }
  return button;
}

export function recentModels(
  menu: HTMLElement,
  prompt: HTMLTextAreaElement,
  supports: (model: string, level: string) => boolean,
  select: (model: string, level: string | null) => void,
  settings: () => Settings | undefined,
): {
  used: (model: string, level: string | null) => void;
  open: () => void;
} {
  const list = menu.querySelector("div");
  const title = menu.querySelector("span");
  if (!list || !title) throw new Error("Missing recent model list");

  let history: Choice[] = [];
  const available = ({ model, level }: Choice) => !level || supports(model, level);

  function choices({ model, level, alternatives }: Settings, query = "") {
    const recent = history.filter(available);
    if (
      model &&
      available({ model, level }) &&
      !recent.some(item => item.model === model && item.level === level)
    ) {
      recent.push({ model, level });
    }
    const seen = new Set(recent.map(item => item.model));
    for (const selector of alternatives) {
      if (!query && recent.length >= 3) break;
      if (!selector || seen.has(selector)) continue;
      seen.add(selector);
      recent.push({ model: selector, level: null });
    }
    if (!query) return recent.slice(0, 3);
    const needle = query.toLocaleLowerCase();
    return recent
      .filter(item => (item.model + " " + label(item)).toLocaleLowerCase().includes(needle))
      .slice(0, 30);
  }

  const trigger = /(?:^|\s)(\/model(?:[ \t]+([^\n]*))?)$/i;
  composerMenu(prompt, menu, trigger, query => {
    const current = settings();
    if (!current) return;
    const matches = choices(current, query);
    title.textContent = query ? "Matching models" : "Recent models";
    return {
      matches: matches.map(choice => ({
        button: row(choice),
        choose: () => {
          if (available(choice)) select(choice.model, choice.level);
        },
      })),
      empty: "No models found",
    };
  });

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
    open() {
      const current = settings();
      if (!current) return;
      const items = choices(current);
      if (!items.length) return;
      menu.setAttribute("role", "menu");
      title.textContent = "Recent models";
      list.replaceChildren(
        ...items.map((choice, index) => {
          const button = row(choice, index + 1);
          button.setAttribute("role", "menuitem");
          button.onclick = () => {
            menu.hidePopover();
            if (available(choice)) select(choice.model, choice.level);
          };
          return button;
        }),
      );
      menu.showPopover();
      list.querySelector("button")?.focus({ preventScroll: true });
    },
  };
}
