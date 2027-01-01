// Scope: Files divider gestures, remembered width preferences, ARIA sizing, and viewport clamping.
// Excludes: Split/overlay/full-view panel mode switching and inert management (file-viewer.ts).

type Range = { min: number; max: number };

const clamp = (value: number, { min, max }: Range) => Math.round(Math.min(max, Math.max(min, value)));

// Widths belong to this window. A temporary constraint does not erase them.
export function filePaneResize(panel: HTMLElement): { sync: () => void } {
  const control = (selector: string) => {
    const node = panel.querySelector<HTMLElement>(selector);
    if (!node) throw new Error("Missing Files resize controls");
    return node;
  };
  const outer = control("#files-resize");
  const inner = control("#files-tree-resize");
  const tree = control("#project-files");
  const sidebar = document.getElementById("sidebar");
  if (!sidebar) throw new Error("Missing Files resize controls");
  const root = document.documentElement;
  const sidebarWidth = () => sidebar.getBoundingClientRect().width;
  // The client origin can change between launches; this is reload memory only.
  const read = (key: string, fallback: number) => {
    try {
      const value = Number(localStorage.getItem(key));
      return Number.isFinite(value) && value > 0 ? value : fallback;
    } catch { return fallback; }
  };
  const save = (key: string, value: number) => {
    try { localStorage.setItem(key, value.toString()); } catch { /* Keep the in-window preference. */ }
  };
  let viewerWidth = read("assistant.files.width", 600);
  let treeWidth = read("assistant.files.tree-width", 250);
  const stop: (() => void)[] = [];
  let mode = "";

  const outerRange = (): Range => {
    const max = Math.max(0, root.clientWidth - sidebar.getBoundingClientRect().width - 320);
    return { min: Math.min(320, max), max };
  };

  const innerRange = (): Range => {
    const available = Math.max(0, panel.getBoundingClientRect().width - 6);
    const min = Math.min(200, available / 2);
    return { min, max: Math.max(min, Math.min(available * 0.6, available - 200)) };
  };

  const write = (handle: HTMLElement, target: HTMLElement, property: string, value: number, range: Range) => {
    const width = clamp(value, range);
    const css = width.toString() + "px";
    if (target.style.getPropertyValue(property) !== css) {
      target.style.setProperty(property, css);
    }
    handle.setAttribute("aria-valuemin", Math.round(range.min).toString());
    handle.setAttribute("aria-valuemax", Math.round(range.max).toString());
    handle.setAttribute("aria-valuenow", width.toString());
    handle.setAttribute("aria-valuetext", width.toString() + " pixels");
  };

  function sync() {
    const full = panel.dataset.fullView !== undefined;
    const overlay = panel.dataset.overlay !== undefined;
    const nextMode = (full ? "full" : "split") + (overlay ? "overlay" : "docked");
    if (mode !== nextMode) {
      mode = nextMode;
      for (const cancel of stop) cancel();
    }
    outer.hidden = outer.inert = full || overlay || panel.hidden === true;
    inner.hidden = inner.inert = tree.hidden === true || panel.hidden === true;
    panel.style.setProperty("--files-left", sidebarWidth().toString() + "px");
    if (full || overlay) stop[0]?.();
    if (panel.hidden || !panel.getBoundingClientRect().width) {
      for (const finish of stop) {
        finish();
      }
      return;
    }
    if (!overlay && !full) {
      write(outer, root, "--viewer-width", viewerWidth, outerRange());
    } else {
      stop[0]?.();
    }
    if (!tree.hidden) {
      write(inner, panel, "--files-tree-width", treeWidth, innerRange());
    } else {
      stop[1]?.();
    }
  }

  function bind(handle: HTMLElement, current: () => number, preferred: () => number, range: () => Range,
    change: (value: number) => void, key: string, defaultWidth: number) {
    let drag: { pointer: number; x: number; width: number; preference: number; focus: Element | null } | undefined;
    const resize = (value: number) => {
      change(clamp(value, range()));
      sync();
    };
    const finish = (commit = false) => {
      if (!drag) return;
      const pointer = drag.pointer;
      const previous = drag.focus;
      const preference = drag.preference;
      drag = undefined;
      if (commit) save(key, preferred());
      else change(preference);
      delete handle.dataset.resizing;
      if (handle.hasPointerCapture(pointer)) {
        handle.releasePointerCapture(pointer);
      }
      if (document.activeElement === handle && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
      sync();
    };
    handle.onpointerdown = event => {
      if (handle.hidden || event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault();
      sync();
      drag = {
        pointer: event.pointerId,
        x: event.clientX,
        width: current(),
        preference: preferred(),
        focus: document.activeElement,
      };
      handle.dataset.resizing = "";
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(event.pointerId);
    };
    handle.onpointermove = event => {
      if (drag?.pointer === event.pointerId) {
        resize(drag.width + drag.x - event.clientX);
      }
    };
    handle.onpointerup = event => {
      if (drag?.pointer === event.pointerId) finish(true);
    };
    handle.onpointercancel = event => {
      if (drag?.pointer !== event.pointerId) return;
      finish();
    };
    handle.onlostpointercapture = () => { finish(); };
    const reset = () => {
      if (handle.hidden || handle.inert) return;
      finish();
      change(defaultWidth);
      save(key, defaultWidth);
      sync();
    };
    handle.ondblclick = reset;
    handle.onkeydown = event => {
      if (handle.hidden || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" && drag) {
        event.preventDefault();
        finish();
        return;
      }
      if (drag) return;
      const step = event.shiftKey ? 32 : 8;
      if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) reset();
        return;
      }
      let width: number | undefined;
      if (event.key === "ArrowLeft") width = current() + step;
      else if (event.key === "ArrowRight") width = current() - step;
      else if (event.key === "Home") width = range().min;
      else if (event.key === "End") width = range().max;
      if (width === undefined) return;
      event.preventDefault();
      resize(width);
      save(key, preferred());
    };
    stop.push(finish);
  }

  bind(outer, () => panel.getBoundingClientRect().width, () => viewerWidth, outerRange, value => {
    viewerWidth = value;
  }, "assistant.files.width", 600);
  bind(inner, () => tree.getBoundingClientRect().width, () => treeWidth, innerRange, value => {
    treeWidth = value;
  }, "assistant.files.tree-width", 250);
  const observer = new ResizeObserver(sync);
  for (const element of [root, sidebar, panel]) {
    observer.observe(element);
  }
  sync();
  return { sync };
}
