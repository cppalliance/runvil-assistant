// Scope: Modal settings dialog controls, preference select bindings, storage-error retry button, and focus return.
// Excludes: Preference state ownership (appearance.ts) and draft-storage persistence (chats/draft-storage.ts).
import type { windowAppearance } from "./appearance";
import type { draftStorage } from "../chats/draft-storage";
import { element } from "./element";

type SettingsPreferences = Pick<
  ReturnType<typeof windowAppearance>,
  "theme" | "sendKey" | "taskbarAttention" | "setTheme" | "setSendKey" | "setTaskbarAttention"
>;

export function settings(
  preferences: SettingsPreferences,
  storage: Pick<ReturnType<typeof draftStorage>, "status" | "remember">,
): { open: () => void; refresh: () => void } {
  const dialog = element("settings", HTMLDialogElement);
  const theme = element("settings-theme", HTMLSelectElement);
  const send = element("send-key", HTMLSelectElement);
  const attention = element("taskbar-attention", HTMLSelectElement);
  const status = element("settings-status", HTMLElement);
  const retry = element("retry-settings", HTMLButtonElement);
  const general = element("settings-general", HTMLElement);
  const appearance = element("settings-appearance", HTMLElement);
  const generalNav = element("settings-general-nav", HTMLButtonElement);
  const appearanceNav = element("settings-appearance-nav", HTMLButtonElement);
  let previous: HTMLElement | null = null;
  let selection: {
    editor: HTMLInputElement | HTMLTextAreaElement;
    value: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | undefined;

  function selectSection(section: "general" | "appearance") {
    general.hidden = section !== "general";
    appearance.hidden = section !== "appearance";
    const selected = section === "general" ? generalNav : appearanceNav;
    const other = section === "general" ? appearanceNav : generalNav;
    selected.setAttribute("aria-current", "page");
    other.removeAttribute("aria-current");
  }
  generalNav.onclick = () => { selectSection("general"); };
  appearanceNav.onclick = () => { selectSection("appearance"); };

  function refresh() {
    theme.value = preferences.theme();
    send.value = preferences.sendKey();
    attention.value = preferences.taskbarAttention();
    status.textContent = storage.status();
    status.hidden = !status.textContent;
    retry.hidden = !status.textContent;
  }
  theme.onchange = () => {
    const value = theme.value;
    if (value === "light" || value === "dark" || value === "system") preferences.setTheme(value);
    refresh();
  };
  send.onchange = () => {
    const value = send.value;
    if (value === "enter" || value === "ctrlEnter") preferences.setSendKey(value);
    refresh();
  };
  attention.onchange = () => {
    const value = attention.value;
    if (value === "all" || value === "approvals" || value === "off") preferences.setTaskbarAttention(value);
    refresh();
  };
  retry.onclick = () => {
    storage.remember();
    refresh();
  };
  element("close-settings", HTMLButtonElement).onclick = () => {
    dialog.close();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    if (previous?.isConnected && previous.getClientRects().length) {
      previous.focus({ preventScroll: true });
    } else {
      element("prompt", HTMLTextAreaElement).focus({ preventScroll: true });
    }
    if (selection && document.activeElement === selection.editor && selection.editor.value === selection.value) {
      selection.editor.setSelectionRange(selection.start, selection.end, selection.direction);
    }
    previous = null;
    selection = undefined;
  };
  return {
    refresh,
    open() {
      if (dialog.open || document.querySelector("dialog[open]")) return;
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      selection = undefined;
      if ((previous instanceof HTMLTextAreaElement || previous instanceof HTMLInputElement)
        && previous.selectionStart !== null && previous.selectionEnd !== null) {
        selection = { editor: previous, value: previous.value, start: previous.selectionStart,
          end: previous.selectionEnd, direction: previous.selectionDirection ?? "none" };
      }
      refresh();
      dialog.showModal();
    },
  };
}
