// Scope: Pointer-capture drag, keyboard sizing, ARIA value sync, and ResizeObserver viewport clamping for #files-resize and #files-tree-resize.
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
  let viewerWidth = 600;
  let treeWidth = 250;
  const stop: (() => void)[] = [];

  const outerRange = (): Range => {
    const max = Math.max(0, root.clientWidth - sidebar.getBoundingClientRect().width - 320);
    return { min: Math.min(380, max), max };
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
    outer.hidden = outer.inert = full;
    panel.style.setProperty("--files-left", sidebarWidth().toString() + "px");
    if (full) stop[0]?.();
    if (panel.hidden || !panel.getBoundingClientRect().width) {
      for (const finish of stop) {
        finish();
      }
      return;
    }
    if (root.clientWidth >= 940) {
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

  function bind(handle: HTMLElement, current: () => number, range: () => Range, change: (value: number) => void) {
    let drag: { pointer: number; x: number; width: number; focus: Element | null } | undefined;
    const resize = (value: number) => {
      change(clamp(value, range()));
      sync();
    };
    const finish = () => {
      const pointer = drag?.pointer;
      const previous = drag?.focus;
      drag = undefined;
      delete handle.dataset.resizing;
      if (pointer !== undefined && handle.hasPointerCapture(pointer)) {
        handle.releasePointerCapture(pointer);
      }
      if (document.activeElement === handle && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
    handle.onpointerdown = event => {
      if (handle.hidden || event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault();
      sync();
      drag = {
        pointer: event.pointerId,
        x: event.clientX,
        width: current(),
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
      if (drag?.pointer === event.pointerId) finish();
    };
    handle.onpointercancel = event => {
      if (drag?.pointer !== event.pointerId) return;
      resize(drag.width);
      finish();
    };
    handle.onlostpointercapture = finish;
    handle.onkeydown = event => {
      if (handle.hidden || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" && drag) {
        event.preventDefault();
        resize(drag.width);
        finish();
        return;
      }
      const step = event.shiftKey ? 32 : 8;
      let width: number | undefined;
      if (event.key === "ArrowLeft") width = current() + step;
      else if (event.key === "ArrowRight") width = current() - step;
      else if (event.key === "Home") width = range().min;
      else if (event.key === "End") width = range().max;
      if (width === undefined) return;
      event.preventDefault();
      resize(width);
    };
    stop.push(finish);
  }

  bind(outer, () => panel.getBoundingClientRect().width, outerRange, value => {
    viewerWidth = value;
  });
  bind(inner, () => tree.getBoundingClientRect().width, innerRange, value => {
    treeWidth = value;
  });
  const observer = new ResizeObserver(sync);
  for (const element of [root, sidebar, panel]) {
    observer.observe(element);
  }
  sync();
  return { sync };
}
