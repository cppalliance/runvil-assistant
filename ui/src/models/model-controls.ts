// Scope: Coordinator wiring the #picker model dialog, saved/recent choices, effort selector, context meter, generation/tool limits, and MCP/plugin controls.
// Excludes: Leaf catalog, effort, quick-menu, context-gauge, numeric-limit, MCP, and plugin picker/browser implementations.
import type { Workspace, Chat } from "../chats/chat";
import type { ComposerActions } from "../composer/composer-actions";
import type { Command, Event } from "../protocol";
import { element } from "../shell/element";
import { modelPicker } from "./model-picker";
import { modelCatalog } from "./model-catalog";
import { effortPicker } from "./effort";
import { recentModels } from "./recent-models";
import { contextMeter, type Usage } from "./context";
import { generationLimit, toolLimit } from "./numeric-limit";
import { mcpPicker } from "./mcp";
import { pluginPicker } from "./plugin-picker";
import { pluginBrowser } from "./plugin-browser";

type ModelEvent = Extract<Event, { kind: "levels" | "catalog" | "mcpServers" | "pluginDetails" }>;

export function modelControls(
  state: Workspace,
  prompt: HTMLTextAreaElement,
  {
    actions,
    ensureChat,
    transmit,
    refresh,
    remember,
  }: {
    actions: () => ComposerActions;
    ensureChat: () => Chat;
    transmit: (command: Command) => boolean;
    refresh: () => void;
    remember: () => void;
  },
): {
  readonly defaultModel: string;
  problem: (chat: Chat) => string;
  open: () => void;
  openRecent: () => void;
  used: ReturnType<typeof recentModels>["used"];
  configure: (settings: Extract<Event, { kind: "ready" }>) => void;
  leave: () => void;
  disconnect: () => void;
  receive: (event: ModelEvent) => void;
  show: (usage: Usage | undefined) => void;
  showContext: ReturnType<typeof contextMeter>;
} {
  const picker = element("picker", HTMLElement);
  const choose = element("choose", HTMLButtonElement);
  const modelName = element("model-name", HTMLElement);
  const showContext = contextMeter(element("context", HTMLElement));
  const popup = modelPicker(picker, prompt, () => state.active, () => actions().canChoose, useModel);
  const catalog = modelCatalog(picker, command => transmit(command), popup.select);
  let defaultModel = "";
  let saved: Partial<Record<string, string>> = {};
  const recent = new Set<string>();
  const available = () => actions().canChoose;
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

  // Only a fresh, explicit submission can use this selection. It is never
  // persisted, inherited by a queued turn or restored on a failed turn.
  const mcp = mcpPicker(name => {
    if (!state.online || !actions().canShare) return;
    if (name) {
      ensureChat().mcp = name;
    } else if (state.active) delete state.active.mcp;
    refresh();
  }, id => transmit({ kind: "listMcpServers", id }));
  const choosePlugins = (selection: string[] | null) => {
    if (!state.online || !actions().writable) return;
    ensureChat().plugins = selection;
    refresh();
    remember();
  };
  const plugins = pluginPicker(choosePlugins);
  const browser = pluginBrowser(choosePlugins, transmit);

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
    popup.close();
    remember();
    refresh();
    prompt.focus();
  }

  function openPicker() {
    if (!available()) return;
    popup.open(state.active?.model || defaultModel);
    const choices = new Map<string, string>();
    for (const [role, selector] of Object.entries(saved)) {
      if (selector) choices.set(selector, [choices.get(selector), role].filter(Boolean).join(", "));
    }
    for (const selector of [...recent].reverse()) if (!choices.has(selector)) choices.set(selector, "Recent");
    catalog.open(choices);
  }
  choose.onclick = openPicker;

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
      const current = actions();
      const locked = !current.canChoose;
      choose.disabled = locked;
      const { active, online } = state;
      const selector = active?.model || defaultModel;
      modelName.textContent = selector || "Choose model";
      effort.show(online ? selector : "", active?.effort ?? null, locked);
      showContext(usage?.model === selector ? usage : undefined);
      const editing = active?.queue.editing;
      mcp.sync(editing ? null : active?.mcp ?? null, online && current.canShare);
      plugins.sync(active?.plugins ?? null, online && current.writable);
      browser.sync(active?.plugins ?? null, online, current.writable);
    },
    configure(settings) {
      popup.close();
      catalog.configure(settings.providers);
      saved = settings.models;
      defaultModel = saved.default ?? "";
      plugins.configure(settings.plugins);
      browser.configure(settings.plugins);
    },
    leave() {
      popup.close();
      mcp.close();
      plugins.close();
      browser.close();
    },
    disconnect() {
      popup.close();
      effort.clear();
      catalog.configure(null);
      mcp.close();
      plugins.close();
      browser.close();
    },
    receive(event) {
      if (event.kind === "pluginDetails") {
        browser.receive(event);
      } else if (event.kind === "mcpServers") {
        mcp.receive(event.id, event.servers);
      } else if (event.kind === "levels") {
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
