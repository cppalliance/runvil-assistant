import type { windowAppearance } from "./appearance";
import type { draftStorage } from "./draft-storage";
import { element } from "./element";

export function settings(
  preferences: Pick<ReturnType<typeof windowAppearance>, "theme" | "sendKey" | "setTheme" | "setSendKey">,
  storage: Pick<ReturnType<typeof draftStorage>, "status" | "remember">,
): { open: () => void; refresh: () => void } {
  const dialog = element("settings", HTMLDialogElement);
  const theme = element("settings-theme", HTMLSelectElement);
  const send = element("send-key", HTMLSelectElement);
  const status = element("settings-status", HTMLElement);
  const retry = element("retry-settings", HTMLButtonElement);
  let previous: HTMLElement | null = null;

  function refresh() {
    theme.value = preferences.theme();
    send.value = preferences.sendKey();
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
  retry.onclick = () => { storage.remember(); refresh(); };
  element("close-settings", HTMLButtonElement).onclick = () => { dialog.close(); };
  dialog.onclose = () => {
    if (previous?.isConnected && previous.getClientRects().length) previous.focus({ preventScroll: true });
    else element("prompt", HTMLTextAreaElement).focus({ preventScroll: true });
    previous = null;
  };
  return {
    refresh,
    open() {
      if (dialog.open || document.querySelector("dialog[open]")) return;
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      refresh();
      dialog.showModal();
    },
  };
}
