// Scope: Client-local sidebar width, pointer and keyboard resizing, and accessible separator state.
// Excludes: Sidebar visibility, chat navigation, Files panel sizing, and host preferences.

const defaultWidth = 260;
const minimum = 240;
const storageKey = "assistant.sidebar-width";

/** Mount once for the window. Temporary viewport constraints never overwrite its preferred width. */
export function sidebarResize(sidebar: HTMLElement, handle: HTMLElement, toggle: HTMLElement): void {
  const root = document.documentElement;
  let preferred = defaultWidth;
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (Number.isFinite(saved) && saved >= minimum && saved <= 520) preferred = saved;
  } catch { /* Device storage is best-effort. */ }
  let drag: { pointer: number; x: number; width: number; preferred: number; origin: Element | null } | undefined;
  let focused = false;
  const maximum = () => Math.max(minimum, Math.min(520, root.clientWidth - 320));
  const width = () => Math.round(Math.min(maximum(), Math.max(minimum, preferred)));
  const available = () => !sidebar.hidden && root.clientWidth >= 768;
  handle.onfocus = () => { focused = true; };
  handle.onblur = () => { if (available()) focused = false; };
  const persist = () => {
    try { localStorage.setItem(storageKey, String(preferred)); } catch { /* Resizing still works. */ }
  };
  const finish = (cancel: boolean) => {
    const active = drag;
    if (!active) return;
    drag = undefined;
    if (cancel) preferred = active.preferred;
    else persist();
    delete handle.dataset.resizing;
    if (handle.hasPointerCapture(active.pointer)) handle.releasePointerCapture(active.pointer);
    if (document.activeElement === handle && active.origin instanceof HTMLElement && active.origin.isConnected
      && !active.origin.closest("[hidden], [inert]")) active.origin.focus({ preventScroll: true });
  };
  const sync = () => {
    if (!available()) finish(true);
    const value = width();
    const css = String(value) + "px";
    if (root.style.getPropertyValue("--sidebar") !== css) root.style.setProperty("--sidebar", css);
    handle.hidden = handle.inert = !available();
    if (handle.hidden && (focused || document.activeElement === handle)) {
      focused = false;
      toggle.focus({ preventScroll: true });
    }
    handle.setAttribute("aria-valuemin", String(minimum));
    handle.setAttribute("aria-valuemax", String(maximum()));
    handle.setAttribute("aria-valuenow", String(value));
    handle.setAttribute("aria-valuetext", String(value) + " pixels");
  };
  const reset = () => { finish(true); preferred = defaultWidth; persist(); sync(); };
  handle.onkeydown = event => {
    if (!available() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && drag) {
      event.preventDefault();
      event.stopPropagation();
      finish(true);
      sync();
      return;
    }
    if (drag) return;
    let next: number;
    if (event.key === "ArrowRight") next = width() + 10;
    else if (event.key === "ArrowLeft") next = width() - 10;
    else if (event.key === "Home") next = minimum;
    else if (event.key === "End") next = maximum();
    else if (event.key === "Enter") { event.preventDefault(); reset(); return; }
    else return;
    event.preventDefault();
    preferred = Math.min(maximum(), Math.max(minimum, next));
    persist();
    sync();
  };
  handle.ondblclick = event => { if (available()) { event.preventDefault(); reset(); } };
  handle.onpointerdown = event => {
    if (!available() || event.button !== 0 || !event.isPrimary || drag) return;
    event.preventDefault();
    drag = { pointer: event.pointerId, x: event.clientX, width: width(), preferred, origin: document.activeElement };
    handle.dataset.resizing = "";
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = event => {
    if (drag?.pointer !== event.pointerId) return;
    preferred = Math.min(maximum(), Math.max(minimum, drag.width + event.clientX - drag.x));
    sync();
  };
  handle.onpointerup = event => { if (drag?.pointer === event.pointerId) { finish(false); sync(); } };
  handle.onpointercancel = event => { if (drag?.pointer === event.pointerId) { finish(true); sync(); } };
  handle.onlostpointercapture = () => { finish(true); sync(); };
  const observer = new ResizeObserver(sync);
  observer.observe(root);
  observer.observe(sidebar);
  sync();
}
