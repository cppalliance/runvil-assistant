// Scope: Files panel #file-menu actions (copy, save, show-in-chat snapshot origin, rich preview, word wrap, and one-turn AGENTS.md sharing) and source-versus-rendered view switching.
// Excludes: Diff and Markdown DOM parsers (diff-preview.ts, transcript/markdown.ts), scroll offset persistence (file-scroll.ts), and snapshot button registry (file-snapshot.ts).
import { copyNotice } from "../shell/clipboard";
import { renderDiff } from "./diff-preview";
import { renderMarkdown } from "../transcript/markdown";
import { menuNavigation } from "../shell/menus";
import { fileScroll } from "./file-scroll";
import { textSaveNotice } from "../shell/save-text";
import type { FileTab } from "./file-tabs";
import { lookupSnapshot, type Snapshot } from "./file-snapshot";
import type { Instructions } from "../protocol";

export type FileSharing = {
  canShare: () => boolean;
  share: (instructions: Instructions) => void;
};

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

export function fileOptions(
  panel: HTMLElement,
  source: HTMLElement,
  preview: HTMLElement,
  chat: () => { richPreview?: boolean } | undefined,
  clearView: () => void,
  workspace: FileSharing,
  currentTab: () => FileTab | undefined,
  origin: () => (() => void) | undefined,
): (file?: Snapshot, path?: string) => void {
  const trigger = panel.querySelector<HTMLButtonElement>("#file-options");
  const notice = panel.querySelector<HTMLElement>('[role="status"]');
  const menu = panel.querySelector<HTMLElement>("#file-menu");
  const copy = menu?.querySelector<HTMLButtonElement>('[role="menuitem"]');
  const rich = menu?.querySelector<HTMLButtonElement>("#rich-preview");
  const wrap = menu?.querySelector<HTMLButtonElement>("#file-wrap");
  const use = menu?.querySelector<HTMLButtonElement>("#use-project-instructions");
  const save = menu?.querySelector<HTMLButtonElement>("#file-save");
  const show = menu?.querySelector<HTMLButtonElement>("#file-show-in-chat");
  const saveHost = panel.querySelector<HTMLElement>("#file-preview-pane");
  if (!trigger || !notice || !menu || !wrap || !copy || !rich || !use || !save || !show || !saveHost) {
    throw new Error("Missing file viewer options");
  }
  const clipboard = copyNotice(notice);
  const saving = textSaveNotice(saveHost);
  const scroll = fileScroll(source, preview, currentTab);
  let displayed: { file: Snapshot; owner: ReturnType<typeof chat>; text: string; name: string } | undefined;
  let offered: object | undefined;
  let saveAttempt: object | undefined;

  const clearSave = () => {
    saveAttempt = undefined;
    saving.clear();
  };

  const dismiss = () => {
    menu.hidePopover();
    trigger.focus();
  };

  let render: typeof renderMarkdown | undefined;
  const setRich = (enabled: boolean) => {
    clearView();
    const rendered = enabled && !!render && render(preview, source.textContent);
    if (enabled && !rendered) rich.hidden = true;
    if (!rendered) preview.replaceChildren();
    preview.hidden = !rendered;
    source.hidden = wrap.hidden = rendered;
    rich.setAttribute("aria-checked", String(rendered));
  };

  rich.onclick = () => {
    const current = chat();
    scroll.view(() => {
      setRich(preview.hidden === true);
    });
    if (current && !rich.hidden) current.richPreview = !preview.hidden;
    dismiss();
  };

  copy.onclick = () => {
    clearSave();
    dismiss();
    void clipboard.copy(source.textContent, "Copied", "Copy failed");
  };

  wrap.onclick = () => {
    wrap.setAttribute("aria-checked", String(source.classList.toggle("wrapped")));
    dismiss();
  };

  let instructions: Instructions | undefined;
  // Only the project browser supplies a path. An attachment with an
  // identical filename must never become a project instruction implicitly.
  menu.onbeforetoggle = event => {
    offered = undefined;
    if (event.newState !== "open") return;
    use.hidden = !instructions || source.hidden || !workspace.canShare();
    const view = displayed;
    const tab = currentTab();
    save.hidden = !view || view.owner !== chat() || tab?.kind !== "snapshot" || tab.file !== view.file;
    const offer = offered = {};
    const reveal = origin();
    show.hidden = !reveal;
    show.onclick = () => {
      if (show.hidden || panel.hidden || !menu.matches(":popover-open") || offered !== offer || !reveal) return;
      dismiss();
      reveal();
    };
    save.onclick = () => {
      const activeTab = currentTab();
      if (
        save.hidden
        || panel.hidden
        || !menu.matches(":popover-open")
        || offered !== offer
        || !view
        || displayed !== view
        || view.owner !== chat()
        || activeTab?.kind !== "snapshot"
        || activeTab.file !== view.file
      ) {
        return;
      }
      const snapshot = { text: view.text, suggestedName: view.name };
      clipboard.clear();
      dismiss();
      const attempt = saveAttempt = {};
      void saving.save(snapshot).catch(() => {
        if (saveAttempt === attempt) clearSave();
      });
    };
  };

  show.onkeydown = save.onkeydown = event => {
    if ((event.key === "Enter" || event.key === " ") && (event.isComposing || event.repeat)) {
      event.preventDefault();
    }
  };

  use.onclick = () => {
    if (!instructions || source.hidden || !workspace.canShare()) return;
    dismiss();
    workspace.share(instructions);
  };

  menuNavigation(menu, [copy, save, show, rich, wrap, use]);

  return scroll.render((file?: Snapshot, path?: string) => {
    const tab = currentTab();
    const next = file && tab?.kind === "snapshot" && tab.file === file
      ? { file, owner: chat(), text: file.text, name: file.name }
      : undefined;
    if (
      displayed?.file !== next?.file
      || displayed?.owner !== next?.owner
      || displayed?.text !== next?.text
      || displayed?.name !== next?.name
    ) {
      displayed = next;
      clearSave();
    }
    offered = undefined;
    const isInstructionsFile = path === "/project/AGENTS.md" || path === "/project/AGENTS.override.md";
    instructions = file && isInstructionsFile && file.text.trim() && new TextEncoder().encode(file.text).length <= 32 * 1024
      ? { path, text: file.text }
      : undefined;
    if (menu.matches(":popover-open")) menu.hidePopover();
    clipboard.clear();
    // Copy always reads the unchanged source. Limit synchronous parsing
    // to the same 64 KiB accepted for an inline text attachment.
    source.textContent = file?.text ?? "";
    render = undefined;
    if (file && file.name.lastIndexOf(".") > 0 && new TextEncoder().encode(file.text).length <= 64 * 1024) {
      if (/\.(?:diff|patch)$/iu.test(file.name)) render = renderDiff;
      else if (/\.(?:markdown|md|mdown|mdx|mkd)$/iu.test(file.name)) render = renderMarkdown;
    }
    rich.hidden = !render;
    setRich(!rich.hidden && (chat()?.richPreview ?? true));
    trigger.hidden = !file;
    if (!file) source.hidden = true;
    source.scrollTo(0, 0);
    preview.scrollTo(0, 0);
  });
}
