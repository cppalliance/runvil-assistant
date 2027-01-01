// Scope: File-tree selection mode, visible-scope ranges, batch action offers and selection toolbar.
// Excludes: Directory requests, viewport mounting, file previews and composer text insertion.
import { copyNotice } from "../shell/clipboard";
import { toastStack } from "../shell/toasts";
import { isProjectPath } from "./project-reference";
import type { AddReferencesResult } from "./file-mentions";

export type FileSelectionOffer = {
  readonly paths: readonly string[];
  current(): boolean;
  add(): void;
};

export type TreeSelection = {
  readonly active: boolean;
  has(path: string): boolean;
  // The complete eligible logical order, not just mounted rows. A scope change
  // retires range anchors/offers but retains checked paths outside this view.
  view(paths: readonly string[], reset?: boolean): void;
  choose(path: string, extend?: boolean): void;
  all(): void;
  cancel(): boolean;
  offer(path: string): FileSelectionOffer | undefined;
};

export function projectTreeSelection(
  host: HTMLElement,
  actions: {
    addToChat(paths: readonly string[], current: () => boolean): AddReferencesResult;
    changed(): void;
    control(): HTMLElement | undefined;
  },
  signal: AbortSignal,
): TreeSelection {
  const bar = document.createElement("section");
  bar.className = "tree-selection";
  bar.ariaLabel = "File selection";
  const start = document.createElement("button");
  start.type = "button";
  start.textContent = "Select files";
  const controls = document.createElement("div");
  const summary = document.createElement("p");
  summary.role = "status";
  const problem = document.createElement("p");
  problem.role = "alert";
  problem.hidden = true;
  const buttons = document.createElement("div");
  const add = document.createElement("button");
  const copy = document.createElement("button");
  const clear = document.createElement("button");
  const cancel = document.createElement("button");
  for (const button of [add, copy, clear, cancel]) button.type = "button";
  clear.textContent = "Clear selection";
  cancel.textContent = "Cancel selection";
  buttons.append(add, copy, clear, cancel);
  controls.append(summary, buttons);
  bar.append(start, controls, problem);
  host.append(bar);
  const clipboard = copyNotice(toastStack(document));
  let active = false;
  let chosen = new Set<string>();
  let scope: readonly string[] = [];
  let anchor: string | undefined;
  let rangeBase: Set<string> | undefined;
  let revision = 0;
  let enterDown = false;
  const available = () => !signal.aborted && host.isConnected && host.checkVisibility({ visibilityProperty: true }) && !host.closest("[inert]");

  // The key's physical lifetime can outlive this tree when insertion creates
  // or switches a draft. Never let a held action Enter become Message's Send.
  document.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.repeat) enterDown = true;
  }, { capture: true, signal });
  document.addEventListener("keyup", event => {
    if (event.key === "Enter") enterDown = false;
  }, { capture: true, signal });
  function holdEnter() {
    if (!enterDown) return;
    const held = new AbortController();
    document.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      if (!event.repeat) { held.abort(); return; }
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal: held.signal });
    document.addEventListener("keyup", event => {
      if (event.key === "Enter") held.abort();
    }, { capture: true, signal: held.signal });
    window.addEventListener("blur", () => { held.abort(); }, { once: true, signal: held.signal });
  }

  function render() {
    start.hidden = active;
    controls.hidden = !active;
    host.classList.toggle("tree-picking", active);
    const count = chosen.size;
    const visible = scope.filter(path => chosen.has(path)).length;
    summary.textContent = count
      ? `${String(count)} file${count === 1 ? "" : "s"} selected${count > visible ? ` · ${String(count - visible)} outside this view` : ""}`
      : "Click files or press Space to select them.";
    add.textContent = `Add ${String(count)} reference${count === 1 ? "" : "s"} to chat`;
    copy.textContent = `Copy ${String(count)} path${count === 1 ? "" : "s"}`;
    add.disabled = copy.disabled = clear.disabled = count === 0;
  }

  function changed() {
    revision++;
    clipboard.clear();
    problem.hidden = true;
    problem.textContent = "";
    render();
    actions.changed();
  }

  function end() {
    if (!active) return false;
    const restore = bar.contains(document.activeElement);
    active = false;
    chosen.clear();
    anchor = undefined;
    rangeBase = undefined;
    changed();
    if (restore && available()) start.focus({ preventScroll: true });
    return true;
  }

  function capture(paths: readonly string[]): FileSelectionOffer {
    const offered = revision;
    const values = Object.freeze([...paths]);
    const valid = () => !signal.aborted && offered === revision;
    const current = () => valid() && available();
    return {
      paths: values,
      current,
      add() {
        if (!current()) return;
        holdEnter();
        const result = actions.addToChat(values, valid);
        // A successful narrow-screen handoff hides Files, but keeps this
        // selection session. A disposed or replaced session is never revived.
        if (!valid()) return;
        if (result.kind === "added") {
          if (!end()) changed();
        }
        else {
          problem.textContent = result.message;
          problem.hidden = false;
        }
      },
    };
  }

  function batch() {
    return active && chosen.size && available() ? capture([...chosen]) : undefined;
  }

  start.onclick = () => {
    if (!available() || active) return;
    active = true;
    chosen.clear();
    anchor = undefined;
    rangeBase = undefined;
    changed();
    actions.control()?.focus();
  };
  cancel.onclick = () => { if (available()) end(); };
  clear.onclick = () => {
    if (!available() || !active || !chosen.size) return;
    chosen.clear();
    anchor = undefined;
    rangeBase = undefined;
    changed();
  };
  add.onclick = () => { batch()?.add(); };
  copy.onclick = () => {
    const offer = batch();
    if (!offer) return;
    void clipboard.copy(async () => {
      try { await navigator.clipboard.writeText(offer.paths.join("\n")); }
      finally { if (!offer.current()) clipboard.clear(); }
    }, "Copied selected paths", "Copy failed. Try again.");
  };
  bar.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing)) {
      event.preventDefault();
    }
  }, { signal });
  signal.addEventListener("abort", () => {
    chosen.clear();
    clipboard.clear();
    bar.remove();
  }, { once: true });
  render();

  return {
    get active() { return active; },
    has: path => chosen.has(path),
    view(paths, reset = false) {
      if (signal.aborted) return;
      const next = [...new Set(paths.filter(isProjectPath))];
      if (!reset && next.length === scope.length && next.every((path, index) => path === scope[index])) return;
      scope = next;
      anchor = undefined;
      rangeBase = undefined;
      changed();
    },
    choose(path, extend = false) {
      if (!active || !available() || !scope.includes(path)) return;
      const from = anchor === undefined ? -1 : scope.indexOf(anchor);
      if (extend && from >= 0) {
        rangeBase ??= new Set(chosen);
        const to = scope.indexOf(path);
        chosen = new Set([...rangeBase, ...scope.slice(Math.min(from, to), Math.max(from, to) + 1)]);
      } else {
        rangeBase = undefined;
        anchor = path;
        if (extend) chosen.add(path);
        else if (!chosen.delete(path)) chosen.add(path);
      }
      changed();
    },
    all() {
      if (!active || !available() || !scope.length) return;
      for (const path of scope) chosen.add(path);
      anchor = undefined;
      rangeBase = undefined;
      changed();
    },
    cancel: end,
    offer(path) {
      if (!available() || !isProjectPath(path)) return undefined;
      if (!active) return capture([path]);
      if (!scope.includes(path)) return undefined;
      if (!chosen.has(path)) {
        chosen = new Set([path]);
        anchor = path;
        rangeBase = undefined;
        changed();
      }
      return capture([...chosen]);
    },
  };
}
