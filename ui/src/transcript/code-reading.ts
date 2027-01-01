// Scope: Code-pane reading positions, live following, Resume controls, and terminal layout restoration.
// Excludes: Markdown parsing, preview source accumulation, transcript scrolling, and code snapshot actions.

export type CodeOrigin = { offset: number; value: string; language: string | null; open: boolean };
export type StreamingMarkdown = {
  readonly element: HTMLElement;
  render: (source: string) => boolean;
  preservesFocus: (active: Element | null) => boolean;
  reset: () => void;
};
type Owner = { finish: (source: string, render: () => boolean) => boolean; reset: () => void };
type PaneRecord = { origin: CodeOrigin };
const origins = new WeakMap<HTMLElement, PaneRecord>();
const liveReaders = new WeakMap<HTMLElement, Owner>();
type TerminalPosition = { top: number; left: number; following: boolean };
const terminalPositions = new WeakMap<HTMLElement, TerminalPosition>();
const laidOut = (pre: HTMLElement) => pre.isConnected && pre.clientHeight > 0 && pre.checkVisibility();
const maximum = (pre: HTMLElement) => Math.max(0, pre.scrollHeight - pre.clientHeight);

function restoreTerminal(pre: HTMLElement) {
  const position = terminalPositions.get(pre);
  if (!position || !laidOut(pre)) return;
  pre.scrollLeft = position.left;
  pre.scrollTop = position.following ? maximum(pre) : position.top;
  terminalPositions.delete(pre);
}

// Compose once for the client transcript. Sync after selection or visibility
// changes; the stable layout observer also handles editor collapse. Only exact
// authoritative panes retain pending positions, consumed on their first layout.
export function codeReadingLayout(transcript: HTMLElement): () => void {
  let body: Element | null = null;
  const observer = new ResizeObserver(sync);
  observer.observe(transcript);
  function sync() {
    const current = transcript.firstElementChild;
    if (body !== current) {
      if (body) observer.unobserve(body);
      body = current;
      if (body) observer.observe(body);
    }
    for (const pre of transcript.querySelectorAll<HTMLElement>("pre")) restoreTerminal(pre);
  }
  sync();
  return sync;
}

// Only parser-produced origins participate. Text, labels and copied attributes
// do not grant a pane the reading position of another block.
export function recordCodePane(pre: HTMLElement, origin: CodeOrigin): void {
  origins.set(pre, { origin: { ...origin } });
}

// A static authoritative render retires the exact reader that owns these panes.
export function finishCodeReading(element: HTMLElement, source: string, render: () => boolean): boolean {
  return liveReaders.get(element)?.finish(source, render) ?? render();
}

type Pane = {
  origin: CodeOrigin;
  pre: HTMLElement;
  button: HTMLButtonElement;
  top: number;
  left: number;
  following: boolean;
  unseen: boolean;
  visible: boolean;
  resuming: boolean;
  frame?: number;
  tick?: number;
  events?: AbortController;
};

// The frame owner calls reset on replay, replacement and release. A paint failure
// retires all reading resources before propagating; literal fallback returns false.
export function codeReading(element: HTMLElement, render: (source: string) => boolean): StreamingMarkdown {
  let source = "";
  let panes = new Map<number, Pane>();
  const measurable = (pre: HTMLElement) => laidOut(pre) && !pre.closest("[hidden], [inert]");
  const nearBottom = (pre: HTMLElement) => maximum(pre) - pre.scrollTop <= 3;

  function cancel(pane: Pane) {
    if (pane.frame !== undefined) cancelAnimationFrame(pane.frame);
    pane.frame = pane.tick = undefined;
  }
  function capture(pane: Pane) {
    if (!measurable(pane.pre)) return;
    pane.top = pane.pre.scrollTop;
    pane.left = pane.pre.scrollLeft;
  }
  function control(pane: Pane) {
    const enabled = pane.origin.open && pane.unseen && measurable(pane.pre) && !nearBottom(pane.pre);
    pane.button.hidden = !enabled && element.ownerDocument.activeElement !== pane.button;
    pane.button.setAttribute("aria-disabled", String(!enabled));
  }
  function place(pane: Pane) {
    if (!measurable(pane.pre)) { pane.visible = false; return; }
    pane.pre.scrollLeft = pane.left;
    pane.pre.scrollTop = pane.following && !pane.resuming ? maximum(pane.pre) : pane.top;
    pane.visible = true;
    capture(pane);
    control(pane);
  }
  function stop(pane: Pane) {
    cancel(pane);
    pane.resuming = false;
    pane.following = false;
    control(pane);
  }
  function advance(pane: Pane) {
    if (!pane.resuming || !measurable(pane.pre)) return;
    const distance = maximum(pane.pre) - pane.pre.scrollTop;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || distance > 2 * pane.pre.clientHeight || distance <= 3) {
      pane.pre.scrollTop = maximum(pane.pre);
      pane.resuming = false;
      capture(pane);
      control(pane);
      return;
    }
    pane.frame = requestAnimationFrame(now => {
      pane.frame = undefined;
      if (!pane.resuming || !measurable(pane.pre)) return;
      const elapsed = Math.min(64, Math.max(0, now - (pane.tick ?? now - 16)));
      pane.tick = now;
      const remaining = maximum(pane.pre) - pane.pre.scrollTop;
      pane.pre.scrollTop += Math.max(1, remaining * (1 - Math.exp(-elapsed / 75)));
      capture(pane);
      control(pane);
      advance(pane);
    });
  }
  let layout: ResizeObserver | undefined;
  function resized(entries: ResizeObserverEntry[]) {
    for (const pane of panes.values()) {
      if (!entries.some(entry => entry.target === pane.pre || pane.pre.contains(entry.target))) continue;
      if (!measurable(pane.pre)) { pane.visible = false; continue; }
      if (!pane.visible || pane.following) place(pane);
      else { capture(pane); control(pane); }
      if (pane.resuming && pane.frame === undefined) advance(pane);
    }
  }

  function release(pane: Pane) {
    cancel(pane);
    pane.events?.abort();
    pane.events = undefined;
    pane.button.remove();
  }
  function reset() {
    layout?.disconnect();
    for (const pane of panes.values()) {
      const focused = element.ownerDocument.activeElement === pane.button;
      release(pane);
      if (focused && measurable(pane.pre)) pane.pre.focus({ preventScroll: true });
    }
    panes.clear();
    source = "";
    if (liveReaders.get(element) === owner) liveReaders.delete(element);
  }
  function button() {
    const result = element.ownerDocument.createElement("button");
    result.type = "button";
    result.className = "code-resume icon";
    result.title = "Resume code scrolling";
    result.setAttribute("aria-label", "Resume code scrolling");
    const icon = element.ownerDocument.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "↓";
    result.append(icon);
    return result;
  }
  function bind(pane: Pane) {
    const events = new AbortController();
    pane.events = events;
    const options = { signal: events.signal };
    pane.pre.addEventListener("scroll", () => {
      if (!measurable(pane.pre)) return;
      capture(pane);
      if (!pane.resuming && pane.following && !nearBottom(pane.pre)) stop(pane);
      control(pane);
    }, options);
    pane.pre.addEventListener("wheel", event => { if (event.deltaY < 0 || pane.resuming) stop(pane); }, options);
    pane.pre.addEventListener("pointerdown", () => { stop(pane); }, options);
    pane.pre.addEventListener("touchmove", () => { stop(pane); }, options);
    pane.button.addEventListener("blur", () => { control(pane); }, options);
    pane.button.addEventListener("click", () => {
      if (pane.button.getAttribute("aria-disabled") === "true") return;
      pane.following = true;
      pane.unseen = false;
      pane.resuming = true;
      cancel(pane);
      advance(pane);
      control(pane);
    }, options);
    pane.pre.parentElement?.append(pane.button);
    layout ??= new ResizeObserver(resized);
    layout.observe(pane.pre);
    if (pane.pre.firstElementChild) layout.observe(pane.pre.firstElementChild);
    place(pane);
    advance(pane);
  }
  function matching(previous: Pane | undefined, next: CodeOrigin): previous is Pane {
    return previous !== undefined && previous.origin.language === next.language
      && next.value.startsWith(previous.origin.value);
  }
  function finish(authoritative: string, commit: () => boolean) {
    const focused = [...panes.values()].find(pane => pane.button === element.ownerDocument.activeElement);
    const transferable = authoritative.startsWith(source);
    for (const pane of panes.values()) capture(pane);
    try {
      if (!commit()) return false;
      if (!transferable) return true;
      for (const pre of element.querySelectorAll<HTMLElement>("pre")) {
        const next = origins.get(pre)?.origin;
        if (!next) continue;
        const old = panes.get(next.offset);
        if (!matching(old, next)) continue;
        terminalPositions.set(pre, { top: old.top, left: old.left, following: old.following });
        restoreTerminal(pre);
        if (focused === old && measurable(pre)) pre.focus({ preventScroll: true });
      }
      return true;
    } finally {
      reset();
    }
  }
  const owner: Owner = { finish, reset };
  return {
    element,
    reset,
    preservesFocus(active) {
      return [...panes.values()].some(pane => pane.button === active && element.contains(active)
        && measurable(pane.pre) && !pane.button.hidden);
    },
    render(nextSource) {
      if (!nextSource.startsWith(source)) reset();
      const previousOwner = liveReaders.get(element);
      if (previousOwner && previousOwner !== owner) previousOwner.reset();
      liveReaders.set(element, owner);
      const previousPanes = panes;
      const focused = [...panes.values()].find(pane => pane.button === element.ownerDocument.activeElement)?.origin.offset;
      for (const pane of panes.values()) { capture(pane); release(pane); }
      layout?.disconnect();
      panes = new Map();
      try {
        if (!render(nextSource)) { reset(); return false; }
        for (const pre of element.querySelectorAll<HTMLElement>("pre")) {
          const record = origins.get(pre);
          if (!record) continue;
          const { origin } = record;
          const previous = previousPanes.get(origin.offset);
          const retained = matching(previous, origin) ? previous : undefined;
          const pane: Pane = retained ?? {
            origin, pre, button: button(), top: 0, left: 0, following: origin.open,
            unseen: false, visible: false, resuming: false,
          };
          if (!pane.following && origin.value !== pane.origin.value) pane.unseen = true;
          pane.pre = pre;
          pane.origin = origin;
          pane.visible = false;
          panes.set(origin.offset, pane);
          bind(pane);
          if (focused === origin.offset && retained && measurable(pane.pre)) {
            pane.button.hidden = false;
            pane.button.focus({ preventScroll: true });
          }
          control(pane);
        }
        source = nextSource;
        return true;
      } catch (error) {
        reset();
        throw error;
      }
    },
  };
}
