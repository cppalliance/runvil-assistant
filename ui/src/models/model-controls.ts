// Scope: Coordinator wiring the #picker model dialog, saved/recent choices, effort selector, context meter, and generation/tool limits.
// Excludes: Leaf implementations for catalog browsing (model-catalog.ts), effort state (effort.ts), quick menu (recent-models.ts), context gauge (context.ts), and limit modals (numeric-limit.ts).
import type { Workspace, Chat } from "../chats/chat";
import type { Command, Event } from "../protocol";
import { element } from "../shell/element";
import { modelCatalog } from "./model-catalog";
import { effortPicker } from "./effort";
import { recentModels } from "./recent-models";
import { contextMeter, type Usage } from "./context";
import { generationLimit, toolLimit } from "./numeric-limit";

export function modelControls(
  state: Workspace,
  prompt: HTMLTextAreaElement,
  {
    ensureChat,
    transmit,
    refresh,
    remember,
    available,
  }: {
    ensureChat: () => Chat;
    transmit: (command: Command) => boolean;
    refresh: () => void;
    remember: () => void;
    available: () => boolean;
  },
): {
  readonly defaultModel: string;
  problem: (chat: Chat) => string;
  open: () => void;
  openRecent: () => void;
  used: ReturnType<typeof recentModels>["used"];
  configure: (settings: Extract<Event, { kind: "ready" }>) => void;
  disconnect: () => void;
  receive: (event: Extract<Event, { kind: "levels" | "catalog" }>) => void;
  show: (usage: Usage | undefined) => void;
  showContext: ReturnType<typeof contextMeter>;
} {
  const picker = element("picker", HTMLDialogElement);
  const model = element("model", HTMLInputElement);
  const choose = element("choose", HTMLButtonElement);
  const modelName = element("model-name", HTMLElement);
  const showContext = contextMeter(element("context", HTMLElement));
  const catalog = modelCatalog(picker, command => transmit(command), useModel);
  let defaultModel = "";
  let saved: Partial<Record<string, string>> = {};
  const recent = new Set<string>();
  const choices = element("choices", HTMLElement);
  const limitHost = {
    ensureChat,
    available,
    changed() {
      remember();
      refresh();
    },
  };
  const generation = generationLimit(state, limitHost);
  const tools = toolLimit(state, limitHost);

  const effort = effortPicker(
    element("effort", HTMLSelectElement),
    selector => transmit({ kind: "inspect", model: selector }),
    level => {
      if (!available()) return;
      const active = ensureChat();
      active.effort = level;
      remember();
      refresh();
    },
  );

  const quickModels = recentModels(
    element("recent-models", HTMLElement),
    prompt,
    effort.supports,
    useModel,
    () => {
      if (!available()) return;
      const roles = Object.values(saved).filter((selector): selector is string => !!selector);
      return {
        model: state.active?.model || defaultModel,
        level: state.active?.effort ?? null,
        alternatives: [...recent].reverse().concat(roles, catalog.selectors()),
      };
    },
  );

  function useModel(selector: string, level?: string | null) {
    if (!available()) return;
    const active = ensureChat();
    if (level !== undefined) {
      active.effort = level;
    } else if ((active.model || defaultModel) !== selector) {
      active.effort = null;
    }
    active.model = selector;
    recent.delete(selector);
    recent.add(selector);
    if (recent.size > 5) {
      const oldest = recent.values().next();
      if (!oldest.done) recent.delete(oldest.value);
    }
    picker.close();
    remember();
    refresh();
    prompt.focus();
  }

  function openPicker() {
    model.value = state.active?.model || defaultModel;
    catalog.prefer(model.value);
    choices.replaceChildren();
    const options = new Map<string, string[]>();
    for (const [role, selector] of Object.entries(saved)) {
      if (!selector) continue;
      const roles = options.get(selector) ?? [];
      roles.push(role);
      options.set(selector, roles);
    }
    for (const selector of [...recent].reverse()) {
      if (!options.has(selector)) options.set(selector, []);
    }
    for (const [selector, roles] of options) {
      const button = document.createElement("button");
      button.type = "button";
      const name = document.createElement("span");
      name.textContent = selector;
      const label = document.createElement("small");
      label.textContent = roles.join(", ") || "Recent";
      button.append(name, label);
      button.setAttribute("aria-pressed", String(selector === model.value));
      button.onclick = () => {
        useModel(selector);
      };
      choices.append(button);
    }
    picker.showModal();
    const choice =
      choices.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
      choices.querySelector("button");
    if (choice) {
      choice.focus();
    } else {
      model.select();
    }
  }

  choices.onkeydown = event => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = Array.from(choices.querySelectorAll("button"));
    const current = buttons.findIndex(button => button === document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    buttons[(current + delta + buttons.length) % buttons.length]?.focus();
  };

  choose.onclick = () => {
    if (available()) openPicker();
  };
  element("cancel", HTMLButtonElement).onclick = () => {
    picker.close();
  };
  element("model-form", HTMLFormElement).onsubmit = event => {
    event.preventDefault();
    if (!model.value.trim()) return;
    useModel(model.value.trim());
  };

  function problem(chat: Chat) {
    return effort.problem(chat.model || defaultModel, chat.effort);
  }

  return {
    get defaultModel() {
      return defaultModel;
    },
    problem,
    used: quickModels.used,
    showContext,
    open() {
      if (available()) openPicker();
    },
    openRecent: quickModels.open,
    show(usage) {
      generation.sync();
      tools.sync();
      const locked = !available();
      choose.disabled = locked;
      const selector = state.active?.model || defaultModel;
      modelName.textContent = selector || "Choose model";
      effort.show(state.online ? selector : "", state.active?.effort ?? null, locked);
      showContext(usage?.model === selector ? usage : undefined);
    },
    configure(settings) {
      catalog.configure(settings.providers);
      saved = settings.models;
      defaultModel = saved.default ?? "";
    },
    disconnect() {
      effort.clear();
      catalog.configure(null);
    },
    receive(event) {
      if (event.kind === "levels") {
        effort.receive(event.model, event.levels);
        refresh();
      } else {
        catalog.receive(event.id, event.models);
        if (event.models) {
          effort.reload();
          refresh();
        }
      }
    },
  };
}
