import { copyNotice } from "./clipboard";
import { renderDiff } from "./diff-preview";
import { renderMarkdown } from "./markdown";
import { menuNavigation } from "./menus";
import { fileScroll } from "./file-scroll";
import type { FileTab } from "./file-tabs";
import type { Instructions } from "./protocol";

export type Snapshot = { name: string; text: string };
export type FileSharing = {
  canShare: () => boolean;
  share: (instructions: Instructions) => void;
};

export function fileOptions(
  panel: HTMLElement, source: HTMLElement, preview: HTMLElement, chat: () => { richPreview?: boolean } | undefined, clearView: () => void,
  workspace: FileSharing, currentTab: () => FileTab | undefined,
): (file?: Snapshot, path?: string) => void {
  const trigger = panel.querySelector<HTMLButtonElement>("#file-options");
  const notice = panel.querySelector<HTMLElement>('[role="status"]');
  const menu = panel.querySelector<HTMLElement>("#file-menu");
  const copy = menu?.querySelector<HTMLButtonElement>('[role="menuitem"]');
  const rich = menu?.querySelector<HTMLButtonElement>("#rich-preview");
  const wrap = menu?.querySelector<HTMLButtonElement>("#file-wrap");
  const use = menu?.querySelector<HTMLButtonElement>("#use-project-instructions");
  if (!trigger || !notice || !menu || !wrap || !copy || !rich || !use) throw new Error("Missing file viewer options");
  const clipboard = copyNotice(notice);
  const scroll = fileScroll(source, preview, currentTab);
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
    scroll.view(() => { setRich(preview.hidden === true); });
    if (current && !rich.hidden) current.richPreview = !preview.hidden;
    dismiss();
  };
  copy.onclick = () => {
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
  menu.onbeforetoggle = () => {
    use.hidden = !instructions || source.hidden || !workspace.canShare();
  };
  use.onclick = () => {
    if (!instructions || source.hidden || !workspace.canShare()) return;
    dismiss();
    workspace.share(instructions);
  };
  menuNavigation(menu, [copy, rich, wrap, use]);
  return scroll.render((file?: Snapshot, path?: string) => {
    instructions = file && (path === "/project/AGENTS.md" || path === "/project/AGENTS.override.md")
      && file.text.trim() && new TextEncoder().encode(file.text).length <= 32 * 1024
      ? { path, text: file.text } : undefined;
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
