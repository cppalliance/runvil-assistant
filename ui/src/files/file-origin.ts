// Scope: Validated Show-in-chat snapshot-origin offer capture, ancestor disclosure expansion, and scroll alignment.
// Excludes: Snapshot button registry (file-snapshot.ts), viewer options menu (file-options.ts), and panel layout coordination (file-viewer.ts).
import { lookupSnapshot } from "./file-snapshot";
import type { FileTab } from "./file-tabs";

// Capture a menu offer for the selected sent snapshot. Its action rechecks the
// same tab, snapshot and loaded chat before changing focus or disclosures.
export function fileOrigin(
  currentTab: () => FileTab | undefined,
  chat: () => { body: HTMLElement } | undefined,
  closeFind: () => void,
  revealChat: () => void,
): () => (() => void) | undefined {
  return () => {
    const tab = currentTab();
    const current = chat();
    if (tab?.kind !== "snapshot" || !current) return;
    const { owner, file } = tab;
    const valid = () =>
      currentTab() === tab
      && chat() === current
      && tab.owner === owner
      && tab.file === file
      && owner.isConnected
      && current.body.contains(owner)
      && lookupSnapshot(owner) === file;
    if (!valid()) return;
    return () => {
      if (!valid()) return;
      closeFind();
      revealChat();
      const groups: HTMLDetailsElement[] = [];
      for (let node = owner.parentElement; node && node !== current.body; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement) groups.push(node);
      }
      const scroll = () => {
        if (valid() && document.activeElement === owner && groups.every(group => group.open)) {
          owner.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        }
      };
      for (const group of groups) {
        if (group.open) continue;
        // Activity disclosures also scroll on their deferred native toggle.
        // Reapply this deliberate destination after those existing handlers.
        group.addEventListener("toggle", scroll, { once: true });
        group.open = true;
      }
      owner.focus({ preventScroll: true });
      scroll();
    };
  };
}
