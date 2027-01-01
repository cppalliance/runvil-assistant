// Scope: One Actions/Chats search session, tabs, modal handoff, and original focus/selection ownership.
// Excludes: Result matching, command availability, chat identities, project filters, archive recovery, and Return admission.
export type SearchScope = "actions" | "chats";
export type SearchSession = { open(scope: SearchScope): void };

// Each entered view receives a fresh capability. Departed views cannot finish
// another visit. Accepted work runs once after close, before its own focus policy.
export type SearchVisit = {
  current(): boolean;
  finish(afterClose?: () => void): void;
};
export type SearchView = {
  readonly panel: HTMLElement;
  readonly input: HTMLInputElement;
  // Capture domain origin and reset per-session filters before the modal opens.
  begin(): void;
  enter(visit: SearchVisit): void;
  leave(): void;
};

type Selection = {
  value: string;
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
};
function selection(target: HTMLElement | undefined): Selection | undefined {
  if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
    && target.selectionStart !== null && target.selectionEnd !== null) {
    return { value: target.value, start: target.selectionStart, end: target.selectionEnd,
      direction: target.selectionDirection ?? "none" };
  }
  return undefined;
}
function restoreSelection(target: HTMLElement, saved: Selection | undefined) {
  if (saved && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
    && target.value === saved.value && document.activeElement === target) {
    target.setSelectionRange(saved.start, saved.end, saved.direction);
  }
}
function available(target: HTMLElement | undefined): target is HTMLElement {
  return !!target?.isConnected && target.checkVisibility() && !target.closest("[inert], :disabled");
}

// Opening from closed starts empty. Switching transfers the exact query/caret;
// selecting the current scope only focuses it. Other dialogs and IME block both.
export function searchSession(dialog: HTMLDialogElement, views: Record<SearchScope, SearchView>, fallback: HTMLElement): SearchSession {
  type Activation = { scope: SearchScope; view: SearchView; visit: SearchVisit };
  let active: Activation | undefined;
  let origin: HTMLElement | undefined;
  let originSelection: Selection | undefined;
  let generation = 0;
  let composing = false;
  let handoffEnter = false;
  const pending: (() => void)[] = [];
  const controls = new Map<SearchScope, HTMLButtonElement>();
  const closeButton = dialog.querySelector<HTMLButtonElement>("#close-search");
  if (!closeButton) throw new Error("Missing search close control");
  const dismiss = closeButton;
  const otherModal = () => Array.from(document.querySelectorAll("dialog[open]"))
    .some(candidate => candidate !== dialog);
  function close(after: () => void) {
    if (!dialog.open) { after(); return; }
    pending.push(after);
    dialog.close();
  }
  function finish(activation: Activation, afterClose?: () => void) {
    if (!activation.visit.current()) return;
    const attempt = generation;
    const previous = origin;
    const liveSelection = selection(previous);
    const saved = liveSelection?.value === originSelection?.value ? originSelection : liveSelection;
    active = undefined;
    origin = undefined;
    originSelection = undefined;
    activation.view.leave();
    close(() => {
      if (generation !== attempt || active || otherModal()) return;
      const target = available(previous) ? previous : available(fallback) ? fallback : undefined;
      if (target) {
        target.focus({ preventScroll: true });
        if (target === previous) restoreSelection(target, saved);
      }
      afterClose?.();
    });
  }
  function open(scope: SearchScope) {
    if (composing || otherModal()) return;
    if (active?.scope === scope) {
      const saved = selection(active.view.input);
      active.view.input.focus();
      restoreSelection(active.view.input, saved);
      return;
    }
    let query = "";
    let caret: Selection | undefined;
    if (active) {
      const outgoing = active;
      query = outgoing.view.input.value;
      caret = selection(outgoing.view.input);
      active = undefined;
      outgoing.view.leave();
    } else {
      generation++;
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      originSelection = selection(origin);
      views.actions.begin();
      views.chats.begin();
    }
    const view = views[scope];
    const activation: Activation = {
      scope,
      view,
      visit: {
        current: () => active === activation && dialog.open && !composing && !otherModal(),
        finish: afterClose => { finish(activation, afterClose); },
      },
    };
    active = activation;
    for (const target of ["actions", "chats"] as const) {
      const selected = target === scope;
      views[target].panel.hidden = views[target].panel.inert = !selected;
      const button = controls.get(target);
      if (button) {
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
        button.onclick = () => { if (activation.visit.current()) open(target); };
      }
    }
    dismiss.onclick = () => { activation.visit.finish(); };
    view.input.value = query;
    view.enter(activation.visit);
    if (!dialog.open) dialog.showModal();
    view.input.focus();
    restoreSelection(view.input, caret);
  }
  const tabs = document.createElement("div");
  tabs.className = "search-tabs";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Search scope");
  for (const scope of ["actions", "chats"] as const) {
    const view = views[scope];
    const button = document.createElement("button");
    button.type = "button";
    button.id = "search-tab-" + scope;
    button.textContent = scope === "actions" ? "Actions" : "Chats";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", view.panel.id);
    button.setAttribute("aria-selected", "false");
    button.tabIndex = -1;
    view.panel.setAttribute("role", "tabpanel");
    view.panel.setAttribute("aria-labelledby", button.id);
    view.panel.hidden = view.panel.inert = true;
    controls.set(scope, button);
    tabs.append(button);
    button.onkeydown = event => {
      if (!active?.visit.current() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      let next: SearchScope;
      if (event.key === "Home") next = "actions";
      else if (event.key === "End") next = "chats";
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") next = scope === "actions" ? "chats" : "actions";
      else return;
      event.preventDefault();
      open(next);
      controls.get(next)?.focus();
    };
  }
  dialog.prepend(tabs);
  dialog.oncancel = event => {
    event.preventDefault();
    active?.visit.finish();
  };
  dialog.onclose = () => {
    const completed = pending.shift();
    if (completed) { completed(); return; }
    if (active && !dialog.open) {
      const departed = active;
      active = undefined;
      departed.view.leave();
      origin = undefined;
      originSelection = undefined;
    }
  };
  document.addEventListener("compositionstart", () => { composing = true; }, true);
  document.addEventListener("compositionend", () => { composing = false; }, true);
  document.addEventListener("keydown", event => {
    const owned = active && event.target instanceof Node && dialog.contains(event.target);
    if (event.key === "Enter") {
      if (event.repeat && (owned || handoffEnter)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!event.repeat) handoffEnter = !!owned;
    }
    if (!owned) return;
    if ((composing || event.isComposing) && ["Enter", "Escape", " "].includes(event.key)
      || event.repeat && event.key === " ") {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      active?.visit.finish();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
  return { open };
}
