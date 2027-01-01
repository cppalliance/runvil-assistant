// Scope: Model picker popover lifetime, manual selection, and focus restoration.
// Excludes: Catalog discovery, active-chat mutation, and capability admission.
import { element } from "../shell/element";

export function modelPicker(
  panel: HTMLElement,
  prompt: HTMLTextAreaElement,
  current: () => object | undefined,
  available: () => boolean,
  select: (selector: string) => void,
): { open: (selector: string) => void; close: () => void; select: (selector: string) => void } {
  const model = element("model", HTMLInputElement);
  const trigger = element("choose", HTMLButtonElement);
  const search = element("find-model", HTMLInputElement);
  const status = element("model-selection-status", HTMLElement);
  let identity: object | undefined;
  let origin: HTMLElement | null = null;
  let selection: [number, number] = [0, 0];
  const place = () => {
    if (!panel.matches(":popover-open")) return;
    const titlebar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--titlebar"));
    panel.style.setProperty("--model-picker-available", String(Math.max(120, trigger.getBoundingClientRect().top - titlebar - 24)) + "px");
  };
  window.addEventListener("resize", place);
  const close = () => { if (panel.matches(":popover-open")) panel.hidePopover(); };
  const restore = () => {
    origin?.focus({ preventScroll: true });
    if (origin === prompt) prompt.setSelectionRange(...selection);
  };
  const choose = (selector: string) => {
    if (!panel.matches(":popover-open")) return;
    if (identity !== current() || !available()) {
      status.textContent = "This chat can no longer change models. Close the picker and try again.";
      status.hidden = false;
      return;
    }
    close();
    select(selector);
  };
  element("model-form", HTMLFormElement).onsubmit = event => {
    event.preventDefault();
    if (model.value.trim()) choose(model.value.trim());
  };
  element("cancel", HTMLButtonElement).onclick = () => { close(); restore(); };
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault(); event.stopPropagation(); close(); restore();
    }
    if (event.key === "Enter" && (event.repeat || event.isComposing)) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  search.addEventListener("input", () => { panel.dataset.searching = String(!!search.value); });
  return {
    close, select: choose,
    open(selector) {
      if (!available() || panel.matches(":popover-open")) return;
      identity = current();
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      selection = [prompt.selectionStart, prompt.selectionEnd];
      model.value = selector;
      status.hidden = true;
      panel.dataset.searching = "false";
      panel.showPopover();
      place();
      search.focus();
    },
  };
}
