// Scope: Sequential provider discovery, cached unified model search, and retry status.
// Excludes: Popover focus lifetime, active-chat assignment, and capability validation.
import type { Command, Event } from "../protocol";
import { element } from "../shell/element";
import { searchResults } from "../shell/search";

type Models = NonNullable<Extract<Event, { kind: "catalog" }>["models"]>;
export function modelCatalog(
  picker: HTMLElement,
  send: (command: Command) => boolean,
  select: (selector: string) => void,
): {
  configure: (providers: string[] | null) => void;
  selectors: () => string[];
  open: (choices: Map<string, string>) => void;
  receive: (id: string, models: Models | null) => void;
} {
  const search = element("find-model", HTMLInputElement);
  const results = element("model-results", HTMLElement);
  const empty = element("no-models", HTMLElement);
  const status = element("catalog-status", HTMLElement);
  const errors = element("catalog-errors", HTMLElement);
  const refresh = element("load-models", HTMLButtonElement);
  const populate = searchResults(search, results, empty);
  const loaded = new Map<string, Models>();
  const failed = new Set<string>();
  let providers: string[] = [];
  let choices = new Map<string, string>();
  let queue: string[] = [];
  let request: { id: string; provider: string } | undefined;
  const visible = () => picker.matches(":popover-open");
  function render(reset = false) {
    const entries = new Map(choices);
    for (const [provider, models] of loaded) {
      for (const [selector, limit] of Object.entries(models)) {
        entries.set(selector, [choices.get(selector), provider, limit ? `${limit.toLocaleString()} token context` : "",
          failed.has(provider) ? "Last loaded list" : ""].filter(Boolean).join(" · "));
      }
    }
    populate(Array.from(entries, ([selector, caption]) => ({
      key: selector, title: selector, caption, choose: () => { select(selector); },
    })), { preserveQuery: !reset, preserveActive: !reset });
    status.textContent = request ? `Loading models from ${request.provider}…` : "";
    status.hidden = !request;
    refresh.disabled = !!request;
    errors.replaceChildren();
    for (const provider of failed) {
      const row = document.createElement("div");
      const message = document.createElement("p");
      message.textContent = `${provider}: Models unavailable.${loaded.has(provider) ? " Showing the last loaded list." : ""}`;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = `Retry ${provider}`;
      retry.disabled = request?.provider === provider || queue.includes(provider);
      retry.onclick = () => { if (!queue.includes(provider) && request?.provider !== provider) { queue.push(provider); next(); } };
      row.append(message, retry); errors.append(row);
    }
  }
  function cancel() {
    if (request) send({ kind: "cancelBrowse" });
    request = undefined; queue = [];
  }
  function next() {
    if (request || !visible()) return;
    const provider = queue.shift();
    if (provider !== undefined) {
      const id = crypto.randomUUID();
      request = { id, provider };
      if (!send({ kind: "browse", id, provider })) {
        failed.add(provider); request = undefined; queue = [];
      }
    }
    render();
  }
  refresh.onclick = () => { cancel(); queue = [...providers]; next(); };
  picker.addEventListener("beforetoggle", event => { if (event.newState === "closed") cancel(); });
  return {
    selectors: () => Array.from(loaded.values()).flatMap(models => Object.keys(models)),
    configure(configured) {
      cancel(); providers = configured ?? []; loaded.clear(); failed.clear();
      render();
    },
    open(saved) {
      choices = saved;
      render(true);
      queue = providers.filter(provider => !loaded.has(provider) && !failed.has(provider));
      next();
    },
    receive(id, models) {
      if (!visible() || id !== request?.id) return;
      const provider = request.provider;
      request = undefined;
      if (models === null) failed.add(provider);
      else { failed.delete(provider); loaded.set(provider, models); }
      next();
    },
  };
}
