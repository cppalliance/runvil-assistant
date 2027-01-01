// Scope: One Actions/Chats search session, scope controls, modal handoff, and original focus/selection ownership.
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
  readonly dialog: HTMLDialogElement;
  readonly input: HTMLInputElement;
  // Capture domain origin and reset per-session filters before either modal opens.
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
export function searchSession(views: Record<SearchScope, SearchView>, fallback: HTMLElement): SearchSession {
  type Activation = { scope: SearchScope; view: SearchView; visit: SearchVisit };
  let active: Activation | undefined;
  let origin: HTMLElement | undefined;
  let originSelection: Selection | undefined;
  let generation = 0;
  let composing = false;
  let handoffEnter = false;
  const pending = new Map<HTMLDialogElement, (() => void)[]>();
  const controls = new Map<SearchScope, Map<SearchScope, HTMLButtonElement>>();
  const closeControls = new Map<SearchScope, HTMLButtonElement>();
  const otherModal = () => Array.from(document.querySelectorAll("dialog[open]"))
    .some(dialog => dialog !== active?.view.dialog);

  function close(view: SearchView, after: () => void) {
    if (!view.dialog.open) { after(); return; }
    const queued = pending.get(view.dialog);
    queued?.push(after);
    view.dialog.close();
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
    close(activation.view, () => {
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
      // Each native close has its own completion. An old queued event must not
      // clear or close a later visit to the same dialog.
      const liveOrigin = selection(origin);
      close(outgoing.view, () => {});
      if (origin && available(origin)) restoreSelection(origin,
        liveOrigin?.value === originSelection?.value ? originSelection : liveOrigin);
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
        current: () => active === activation && view.dialog.open && !composing && !otherModal(),
        finish: afterClose => { finish(activation, afterClose); },
      },
    };
    active = activation;
    for (const [target, button] of controls.get(scope) ?? []) {
      button.setAttribute("aria-pressed", String(target === scope));
      button.onclick = () => { if (activation.visit.current()) open(target); };
    }
    const closeButton = closeControls.get(scope);
    if (closeButton) closeButton.onclick = () => { activation.visit.finish(); };
    view.input.value = query;
    view.enter(activation.visit);
    view.dialog.showModal();
    view.input.focus();
    restoreSelection(view.input, caret);
  }
  for (const scope of ["actions", "chats"] as const) {
    const view = views[scope];
    const queue: (() => void)[] = [];
    pending.set(view.dialog, queue);
    const closeButton = view.dialog.querySelector("button");
    if (!closeButton) throw new Error("Missing search close control");
    const group = document.createElement("div");
    group.className = "search-field";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Search scope");
    const buttons = new Map<SearchScope, HTMLButtonElement>();
    for (const target of ["actions", "chats"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      const label = document.createElement(target === scope ? "strong" : "span");
      label.textContent = target === "actions" ? "Actions" : "Chats";
      button.append(label);
      button.setAttribute("aria-pressed", String(target === scope));
      buttons.set(target, button);
      group.append(button);
    }
    controls.set(scope, buttons);
    const field = view.input.closest(".search-field");
    if (field) field.after(group);
    else view.dialog.append(group);
    closeControls.set(scope, closeButton);
    view.dialog.oncancel = event => {
      event.preventDefault();
      if (active?.scope === scope) active.visit.finish();
    };
    view.dialog.onclose = () => {
      const completed = queue.shift();
      if (completed) { completed(); return; }
      if (active?.scope === scope && !view.dialog.open) {
        // Also retire an externally closed dialog. Normal dismissal uses finish.
        const departed = active;
        active = undefined;
        departed.view.leave();
        origin = undefined;
        originSelection = undefined;
      }
    };
  }
  document.addEventListener("compositionstart", () => { composing = true; }, true);
  document.addEventListener("compositionend", () => { composing = false; }, true);
  document.addEventListener("keydown", event => {
    const owned = active && event.target instanceof Node && active.view.dialog.contains(event.target);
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
