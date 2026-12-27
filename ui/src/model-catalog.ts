import type { Command, Event } from "./protocol";
import { searchResults } from "./search";

export function modelCatalog(
  picker: HTMLDialogElement,
  send: (command: Command) => boolean,
  select: (selector: string) => void,
): {
  configure: (providers: string[] | null) => void;
  selectors: () => string[];
  prefer: (selector: string) => void;
  receive: (id: string, models: Extract<Event, { kind: "catalog" }>["models"]) => void;
} {
  const panel = picker.querySelector<HTMLElement>("#catalog");
  const provider = picker.querySelector("select");
  const load = picker.querySelector<HTMLButtonElement>("#load-models");
  const status = picker.querySelector<HTMLElement>("#catalog-status");
  const browser = picker.querySelector<HTMLElement>("#browse-models");
  const search = picker.querySelector<HTMLInputElement>("#find-model");
  const results = picker.querySelector<HTMLElement>("#model-results");
  const empty = picker.querySelector<HTMLElement>("#no-models");
  if (!panel || !provider || !load || !status || !browser || !search || !results || !empty) {
    throw new Error("Missing provider controls");
  }
  const populate = searchResults(search, results, empty);
  const loaded = new Map<string, string[]>();
  let request: string | undefined;
  const reset = () => {
    if (request) send({ kind: "cancelBrowse" });
    request = undefined;
    load.disabled = false;
    browser.hidden = true;
    status.hidden = true;
    populate([]);
  };
  const message = (text: string) => {
    status.textContent = text;
    status.hidden = !text;
  };
  load.onclick = () => {
    reset();
    const id = crypto.randomUUID();
    if (!send({ kind: "browse", id, provider: provider.value })) {
      message("Reconnect to load models.");
      return;
    }
    request = id;
    load.disabled = true;
    message("Loading models…");
  };
  provider.onchange = reset;
  picker.addEventListener("close", () => { if (!picker.open) reset(); });
  return {
    selectors: () => Array.from(loaded.values()).flat(),
    configure(providers) {
      reset();
      // Losing a socket cancels its pending listing. Completed discoveries
      // live with the app. Drop providers absent from the next ready frame.
      if (providers) {
        for (const id of loaded.keys()) {
          if (!providers.includes(id)) loaded.delete(id);
        }
      }
      panel.hidden = !providers?.length;
      provider.replaceChildren(...(providers ?? []).map(id => new Option(id, id)));
    },
    prefer(selector) {
      reset();
      const matching = Array.from(provider.options).find(option => selector.startsWith(option.value + "/"));
      if (matching) provider.value = matching.value;
    },
    receive(id, models) {
      if (!picker.open || id !== request) return;
      request = undefined;
      load.disabled = false;
      if (!models) {
        message("Models unavailable. Check the provider or enter a model below.");
        return;
      }
      message("");
      browser.hidden = false;
      loaded.set(provider.value, Object.keys(models));
      populate(Object.entries(models).map(([title, limit]) => ({
        title,
        caption: limit ? limit.toLocaleString() + " token context" : "",
        choose: () => { select(title); },
      })));
      search.focus();
    },
  };
}
