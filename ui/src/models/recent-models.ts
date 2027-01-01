// Scope: Recent model/effort history, the #recent-models quick-switch menu, and /model inline command completion.
// Excludes: Active-chat model assignment (model-controls.ts), effort capability lookups (effort.ts), and shared trigger popover mechanics (composer/composer-menu.ts).
import { effortLabel } from "./effort";
import { composerMenu } from "../composer/composer-menu";
import { z } from "zod";

type Choice = { model: string; level: string | null };
type Settings = Choice & { alternatives: string[] };
const STORAGE_KEY = "assistant.recentModels";
const MAX_CACHE_LENGTH = 65_536;
const selectorSchema = z.string().min(1).max(1024);
const choiceSchema = z.object({ model: selectorSchema, level: z.string().min(1).max(64).nullable() });
const cacheSchema = z.object({ selected: z.array(z.unknown()), used: z.array(z.unknown()) });

function restore() {
  const selected: string[] = [];
  const used: Choice[] = [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > MAX_CACHE_LENGTH) return { selected, used };
    const cached = cacheSchema.safeParse(JSON.parse(raw) as unknown);
    if (!cached.success) return { selected, used };
    for (const value of cached.data.selected) {
      const item = selectorSchema.safeParse(value);
      if (item.success && !selected.includes(item.data)) selected.push(item.data);
      if (selected.length === 5) break;
    }
    for (const value of cached.data.used) {
      const item = choiceSchema.safeParse(value);
      if (item.success && !used.some(choice => choice.model === item.data.model && choice.level === item.data.level)) {
        used.push(item.data);
      }
      if (used.length === 30) break;
    }
  } catch { /* History is optional when storage is unavailable or malformed. */ }
  return { selected, used };
}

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

// History never selects a model or restores capability authority. Storage is
// best effort; selected/used still work in this window if it is unavailable.
export function recentModels(
  menu: HTMLElement,
  prompt: HTMLTextAreaElement,
  supports: (model: string, level: string) => boolean,
  select: (model: string, level: string | null) => void,
  settings: () => Settings | undefined,
): {
  selected: (model: string) => void;
  selectors: () => string[];
  used: (model: string, level: string | null) => void;
  open: () => void;
} {
  const list = menu.querySelector("div");
  const title = menu.querySelector("span");
  if (!list || !title) throw new Error("Missing recent model list");

  const cached = restore();
  let selected = cached.selected;
  let history = cached.used;
  const available = ({ model, level }: Choice) => !level || supports(model, level);

  function save() {
    try {
      const raw = JSON.stringify({ selected, used: history });
      if (raw.length <= MAX_CACHE_LENGTH) localStorage.setItem(STORAGE_KEY, raw);
    } catch { /* Keep this window's history when storage is unavailable or full. */ }
  }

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
    selected(model) {
      if (!selectorSchema.safeParse(model).success) return;
      selected = [model, ...selected.filter(item => item !== model)].slice(0, 5);
      save();
    },
    selectors: () => [...selected],
    used(model, level) {
      if (!choiceSchema.safeParse({ model, level }).success) return;
      history = history.filter(item => item.model !== model || item.level !== level);
      history.unshift({ model, level });
      history.length = Math.min(30, history.length);
      save();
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
