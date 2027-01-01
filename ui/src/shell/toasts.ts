// Scope: One client-document notice stack, action rendering, dismissal lifetimes, and modal placement.
// Excludes: Operation authority, async retries, host state, and deciding which domain outcomes warrant a notice.

export type ToastOptions = {
  message: string;
  tone?: "info" | "success" | "error";
  /** Milliseconds; omitted means 5000, and zero stays until dismissed. */
  duration?: number;
  /** Labels are unique within this notice and identify surviving focused actions. */
  actions?: readonly { label: string; run: () => void }[];
};
export type ToastHandle = {
  /** Replaces all content/lifetime. Removed focused actions yield to the first action or Dismiss. Retired handles stay dismissed. */
  update: (options: ToastOptions) => void;
  dismiss: () => void;
};
export type Toasts = { show: (options: ToastOptions) => ToastHandle };

const stacks = new WeakMap<Document, Toasts>();

function validate(options: ToastOptions) {
  const duration = options.duration ?? 5000;
  if (!Number.isFinite(duration) || duration < 0) throw new Error("Toast duration must be a nonnegative number");
  const labels = options.actions?.map(action => action.label) ?? [];
  if (new Set(labels).size !== labels.length) throw new Error("Toast action labels must be unique");
  return duration;
}

/** One viewport stack per document, including inside native modals. Showing never takes focus; updates only recover focus already inside that notice. */
export function toastStack(document: Document): Toasts {
  const existing = stacks.get(document);
  if (existing) return existing;
  const stack = document.createElement("section");
  stack.className = "toast-stack";
  stack.setAttribute("aria-label", "Notifications");
  stack.hidden = true;
  document.body.append(stack);
  let modals: HTMLDialogElement[] = [];
  let enterDown = false;
  let handoffEnter = false;
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    enterDown = true;
    if (handoffEnter && event.repeat) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => {
    if (event.key === "Enter") enterDown = handoffEnter = false;
  }, true);

  function retirePresentation() {
    if (stack.popover !== "manual") return;
    if (stack.matches(":popover-open")) stack.hidePopover();
    stack.removeAttribute("popover");
  }
  function place() {
    const open = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog:modal"));
    modals = modals.filter(dialog => open.includes(dialog));
    for (const dialog of open) if (!modals.includes(dialog)) modals.push(dialog);
    const host = modals.at(-1) ?? document.body;
    const focused = document.activeElement;
    const retain = focused instanceof HTMLElement && stack.contains(focused);
    if (stack.parentElement !== host) {
      retirePresentation();
      host.append(stack);
    }
    if (host instanceof HTMLDialogElement && !stack.hidden) {
      // Modal ancestry preserves interactivity. Its own top-layer box keeps
      // fixed positioning relative to the viewport despite modal glass/motion.
      stack.popover = "manual";
      if (!stack.matches(":popover-open")) stack.showPopover();
    } else retirePresentation();
    if (retain && document.activeElement === document.body) focused.focus({ preventScroll: true });
  }
  document.addEventListener("beforetoggle", event => {
    if (!(event.target instanceof HTMLDialogElement) || !("newState" in event)) return;
    if (event.newState === "open") {
      modals = modals.filter(dialog => dialog !== event.target);
      modals.push(event.target);
    } else if (stack.parentElement === event.target) {
      // A selected command may run as soon as close finishes. Retire now so
      // its ordinary popover guards cannot mistake a notice for a picker.
      retirePresentation();
    }
    queueMicrotask(place);
  }, true);
  // Dialogs live in the browser's top layer; a large z-index cannot cross it.
  const observer = new MutationObserver(place);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });

  const toasts: Toasts = {
    show(options) {
      validate(options);
      place();
      const row = document.createElement("div");
      row.className = "toast";
      const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const message = document.createElement("p");
      message.role = "status";
      const actions = document.createElement("div");
      actions.className = "toast-actions";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Dismiss";
      close.setAttribute("aria-label", "Dismiss notification");
      row.append(message, actions, close);
      stack.append(row);
      stack.hidden = false;
      let dismissed = false;
      let revision = 0;
      let hovering = false;
      let remaining = 0;
      let persistent = false;
      let started = 0;
      let timer: number | undefined;
      let buttons = new Map<string, HTMLButtonElement>();

      function stopClock() {
        if (timer === undefined) return;
        window.clearTimeout(timer);
        timer = undefined;
        remaining = Math.max(0, remaining - (performance.now() - started));
      }
      function dismiss() {
        if (dismissed) return;
        dismissed = true;
        revision++;
        stopClock();
        const restore = row.contains(document.activeElement);
        const peers = Array.from(stack.children);
        const index = peers.indexOf(row);
        const neighbor = peers[index + 1] ?? peers[index - 1];
        row.remove();
        stack.hidden = stack.childElementCount === 0;
        if (stack.hidden) retirePresentation();
        if (restore) {
          const host = stack.parentElement ?? document.body;
          const availableOrigin = origin?.isConnected && origin.checkVisibility()
            && !origin.closest("[inert], :disabled") && (!(host instanceof HTMLDialogElement) || host.contains(origin));
          const target = neighbor?.querySelector<HTMLElement>("button")
            ?? (availableOrigin ? origin : null)
            ?? host.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
          target?.focus({ preventScroll: true });
        }
      }
      function startClock() {
        if (dismissed || timer !== undefined || persistent || hovering || row.contains(document.activeElement)) return;
        if (remaining === 0) { dismiss(); return; }
        started = performance.now();
        timer = window.setTimeout(dismiss, remaining);
      }
      function update(next: ToastOptions) {
        if (dismissed) return;
        const duration = validate(next);
        stopClock();
        const current = ++revision;
        message.textContent = next.message;
        row.dataset.tone = next.tone ?? "info";
        const focused = document.activeElement;
        const actionFocused = actions.contains(focused);
        const keep = new Map<string, HTMLButtonElement>();
        for (const action of next.actions ?? []) {
          const button = buttons.get(action.label) ?? document.createElement("button");
          button.type = "button";
          button.textContent = action.label;
          button.onclick = () => {
            if (!dismissed && revision === current) {
              handoffEnter = enterDown;
              action.run();
            }
          };
          button.onkeydown = event => {
            if (event.isComposing || event.repeat) event.preventDefault();
          };
          keep.set(action.label, button);
        }
        for (const [label, button] of buttons) if (!keep.has(label)) button.remove();
        const ordered = Array.from(keep.values());
        for (const [index, button] of ordered.entries()) {
          if (actions.children[index] !== button) actions.insertBefore(button, actions.children[index] ?? null);
        }
        buttons = keep;
        if (actionFocused) {
          const retained = ordered.find(button => button === focused);
          const target = retained ?? ordered[0] ?? close;
          if (document.activeElement !== target) target.focus({ preventScroll: true });
        }
        remaining = duration;
        persistent = duration === 0;
        startClock();
      }
      row.onpointerenter = () => { hovering = true; stopClock(); };
      row.onpointerleave = () => { hovering = false; startClock(); };
      row.addEventListener("focusin", stopClock);
      row.addEventListener("focusout", () => { queueMicrotask(startClock); });
      close.onclick = () => { handoffEnter = enterDown; dismiss(); };
      update(options);
      place();
      return { update, dismiss };
    },
  };
  stacks.set(document, toasts);
  return toasts;
}
