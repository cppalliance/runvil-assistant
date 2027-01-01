// Scope: F6 traversal of usable workspace regions and preservation of the live Message selection.
// Excludes: Panel visibility, child keyboard navigation, chat/file activation, and modal focus loops.
import { element } from "./element";

export function regionFocus(sidebarOverlayOpen: () => boolean): { handleKey: (event: KeyboardEvent) => boolean } {
  const sidebar = element("sidebar", HTMLElement);
  const conversation = element("transcript", HTMLElement);
  const message = element("prompt", HTMLTextAreaElement);
  const files = element("file-viewer", HTMLElement);
  const composer = message.closest(".composer");
  const main = conversation.closest("main");
  if (!composer || !main) throw new Error("Missing focus regions");
  const regions = [sidebar, conversation, message, files];
  for (const target of [sidebar, conversation, files]) {
    target.tabIndex = -1;
    target.classList.add("focus-region");
  }
  let composing = false;
  document.addEventListener("compositionstart", () => { composing = true; }, true);
  document.addEventListener("compositionend", () => { composing = false; }, true);
  const usable = (target: HTMLElement) => target.isConnected
    && target.checkVisibility({ visibilityProperty: true })
    && !target.closest("[hidden], [inert], :disabled");
  return {
    handleKey(event) {
      if (event.defaultPrevented || event.key !== "F6" || event.ctrlKey || event.metaKey || event.altKey
        || event.getModifierState("AltGraph") || event.isComposing || composing) return false;
      event.preventDefault();
      if (event.repeat || sidebarOverlayOpen() || document.querySelector("dialog[open], :popover-open")) return true;
      const active = document.activeElement;
      const current = composer.contains(active) ? 2 : main.contains(active) ? 1
        : sidebar.contains(active) ? 0 : files.contains(active) ? 3 : -1;
      const step = event.shiftKey ? -1 : 1;
      const start = current < 0 ? (event.shiftKey ? 0 : -1) : current;
      for (let offset = 1; offset <= regions.length; offset++) {
        const index = (start + offset * step + regions.length) % regions.length;
        const target = regions[index];
        if (!target || !usable(target)) continue;
        if (index === current) return true;
        const { value, selectionStart, selectionEnd, selectionDirection } = message;
        target.focus({ preventScroll: true });
        if (target === message && document.activeElement === message && message.value === value) {
          message.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
        }
        return true;
      }
      return true;
    },
  };
}
