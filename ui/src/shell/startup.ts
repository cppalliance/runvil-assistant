// Scope: One-time startup surface isolation and handoff to a connected or recoverable workspace.
// Excludes: Connection retries, host readiness decisions, appearance persistence, and window chrome.

export function startupSurface(body: HTMLElement, surface: HTMLElement): { reveal: (focus: HTMLElement) => void } {
  let starting = true;
  const controls = Array.from(body.children).flatMap(child =>
    child.tagName === "HEADER" ? Array.from(child.children).filter(control => control.id !== "window-controls") : [child],
  );
  const isolated = controls.filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child !== surface && !child.inert,
  );
  for (const child of isolated) child.inert = true;
  const blockShortcuts = (event: KeyboardEvent) => {
    // Keep browser/OS shortcuts available without opening hidden app dialogs.
    if (event.altKey && event.key === "F4") return;
    event.stopImmediatePropagation();
  };
  document.addEventListener("keydown", blockShortcuts, true);
  return {
    reveal(focus) {
      if (!starting) return;
      starting = false;
      for (const child of isolated) child.inert = false;
      document.removeEventListener("keydown", blockShortcuts, true);
      delete body.dataset.starting;
      surface.hidden = true;
      focus.focus({ preventScroll: true });
    },
  };
}
