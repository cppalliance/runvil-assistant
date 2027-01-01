// Scope: About dialog content, native client version lookup, and modal keyboard and focus lifecycle.
// Excludes: Host metadata, menu dispatch, application updates, and global shortcuts.
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";

/** Create one About dialog and return its repeat-safe opener. Closing permits a fresh version lookup. */
export function aboutDialog(): () => void {
  const dialog = document.createElement("dialog");
  dialog.id = "about";
  dialog.setAttribute("aria-labelledby", "about-title");
  const title = document.createElement("h2");
  title.id = "about-title";
  title.textContent = "About Runvil Assistant";
  const version = document.createElement("p");
  version.setAttribute("role", "status");
  const form = document.createElement("form");
  form.method = "dialog";
  form.className = "dialog-actions";
  const close = document.createElement("button");
  close.type = "submit";
  close.textContent = "Close";
  form.append(close);
  dialog.append(title, version, form);
  document.body.append(dialog);

  let opening = 0;
  let restoreSelection: (() => void) | undefined;
  let handoffEnter = false;
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    opening++;
    const restore = restoreSelection;
    restoreSelection = undefined;
    restore?.();
  });
  dialog.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      if (event.isComposing || event.repeat) event.preventDefault();
      else handoffEnter = true;
    } else if (
      event.key === "Escape"
      && !event.isComposing
      && !event.ctrlKey
      && !event.altKey
      && !event.metaKey
      && !event.shiftKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    }
  });
  // Native dialog focus return must not let a held Close activation submit a draft.
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter && !dialog.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => {
    if (event.key === "Enter") handoffEnter = false;
  }, true);

  const readVersion = async (current: number) => {
    let text: string;
    try {
      text = "Version " + await getVersion();
    } catch {
      text = "Version unavailable";
    }
    if (dialog.open && opening === current) version.textContent = text;
  };
  return () => {
    if (dialog.open) return;
    const current = ++opening;
    const origin = document.activeElement;
    restoreSelection = undefined;
    if (
      (origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement)
      && origin.selectionStart !== null
      && origin.selectionEnd !== null
    ) {
      const { value, selectionStart, selectionEnd, selectionDirection } = origin;
      restoreSelection = () => {
        if (
          origin.isConnected
          && document.activeElement === origin
          && origin.value === value
          && !origin.closest("[inert], :disabled")
        ) {
          origin.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
        }
      };
    }
    handoffEnter = false;
    const native = isTauri();
    version.textContent = native ? "Loading version…" : "Browser client";
    dialog.showModal();
    close.focus();
    if (native) void readVersion(current);
  };
}
