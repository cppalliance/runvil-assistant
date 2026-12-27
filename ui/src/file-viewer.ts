import { draftMentions } from "./draft-mentions";
import { copyNotice } from "./clipboard";
import type { FileSearch } from "./file-search";
import type { findInView } from "./find";
import { goToLine } from "./go-to-line";
import { renderDiff } from "./diff-preview";
import { renderMarkdown } from "./markdown";
import { menuNavigation } from "./menus";
import type { projectFiles } from "./project-files";
import { referencePath } from "./project-reference";
import type { Instructions } from "./protocol";
import { projectTree } from "./project-tree";

// A text attachment always opens the exact snapshot shown on its chip.
// Never resolve the provider-facing path against the local machine.
type Snapshot = { name: string; text: string };
type ProjectPanel = {
  files: ReturnType<typeof projectFiles>;
  search: (project: string) => FileSearch;
  project: () => string | null;
  addToChat: (path: string) => void;
  canShare: () => boolean;
  share: (instructions: Instructions) => void;
};
type ViewerChat = { richPreview?: boolean; project: string | null; body: HTMLElement };
type CurrentChat = () => ViewerChat | undefined;
const snapshots = new WeakMap<HTMLButtonElement, Snapshot>();

export function openFileButton(file: Snapshot): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "open-file";
  button.title = "Open file";
  button.textContent = file.name;
  button.setAttribute("aria-label", "Open file " + file.name);
  button.setAttribute("aria-controls", "file-viewer");
  button.setAttribute("aria-expanded", "false");
  snapshots.set(button, file);
  return button;
}

export function fileViewer(
  panel: HTMLElement, chat: CurrentChat, find: Pick<ReturnType<typeof findInView>, "inFile" | "releaseFile" | "close">,
  clearSelection: () => void, workspace: ProjectPanel,
): {
  sync: () => void;
  leaveProject: () => void;
  searchTarget: () => HTMLElement | undefined;
  revealChat: () => void;
  toggle: () => boolean;
  reopen: () => void;
} {
  const title = panel.querySelector("h2");
  const close = panel.querySelector<HTMLButtonElement>(".close");
  const source = panel.querySelector<HTMLPreElement>(".file-source");
  const preview = panel.querySelector<HTMLElement>(".file-preview");
  const main = document.querySelector("main");
  const sidebar = document.getElementById("sidebar");
  const trigger = document.getElementById("toggle-panel");
  const prompt = document.querySelector<HTMLTextAreaElement>("#prompt");
  const mentions = prompt && draftMentions(prompt);
  if (!title || !close || !source || !preview || !main || !sidebar || !trigger) throw new Error("Missing file viewer");
  const clearLine = goToLine(panel, source, find);
  const clearView = () => {
    panel.querySelector<HTMLElement>("#project-files :popover-open")?.hidePopover();
    clearLine();
    find.releaseFile();
    clearSelection();
  };
  const { project } = workspace;
  const showFile = fileOptions(panel, source, preview, chat, clearView, workspace);
  const content = () => source.hidden ? preview : source;
  const browser = projectBrowser(panel, title, workspace, showFile, content);
  const focusFile = () => { (browser.control() ?? content()).focus({ preventScroll: true }); };
  // Opening the Edit menu temporarily moves focus out of either pane.
  let focused = false;
  panel.addEventListener("focusin", () => { focused = true; });
  main.addEventListener("focusin", () => { focused = false; });
  sidebar.addEventListener("focusin", () => { focused = false; });
  const overlay = matchMedia("(width < 940px)");
  let owner: HTMLButtonElement | undefined;
  // Selection changes rebuild all draft chips. Match the original snapshot,
  // never a filename or path. History must not keep removed files alive.
  const closed = new WeakMap<ViewerChat, WeakRef<Snapshot>[]>();

  const layout = () => {
    main.inert = sidebar.inert = overlay.matches && !panel.hidden;
    if (main.inert && !panel.contains(document.activeElement)) focusFile();
  };
  overlay.addEventListener("change", layout);

  const display = (visible: boolean) => {
    panel.hidden = !visible;
    trigger.hidden = !owner && !project();
    trigger.setAttribute("aria-pressed", String(visible));
    owner?.setAttribute("aria-expanded", String(visible));
    layout();
  };
  const closeTab = (restore: boolean) => {
    browser.release();
    showFile();
    title.textContent = "";
    const previous = owner;
    const current = chat();
    const file = previous && snapshots.get(previous);
    if (restore && current && file) {
      const history = closed.get(current) ?? [];
      history.push(new WeakRef(file));
      closed.set(current, history.slice(-25));
    }
    previous?.setAttribute("aria-expanded", "false");
    owner = undefined;
    display(false);
    if (restore) (previous ?? trigger).focus({ preventScroll: true });
  };
  // Temporarily hiding a tab keeps its DOM, including the scroll offsets.
  const collapse = () => {
    const restore = panel.contains(document.activeElement);
    clearView();
    display(false);
    if (restore) (owner ?? trigger).focus({ preventScroll: true });
  };
  const toggle = () => {
    if (!owner && !browser.active()) {
      const id = project();
      if (!id) return false;
      browser.start(id);
      display(true);
      focusFile();
      return true;
    }
    if (panel.hidden) display(true);
    else collapse();
    return true;
  };
  trigger.onclick = toggle;
  close.onclick = () => { closeTab(true); };
  panel.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented || panel.querySelector(":popover-open")) return;
    const shortcut = event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
      && (event.code === "KeyW" || event.key === "F4");
    if (!shortcut && (event.key !== "Escape" || find.inFile())) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) closeTab(true);
  };
  const openTab = (button: HTMLButtonElement) => {
    const file = snapshots.get(button);
    if (!file) return;
    if (owner !== button) {
      owner?.setAttribute("aria-expanded", "false");
      browser.release();
      owner = button;
      title.textContent = file.name;
      display(true);
      showFile(file);
    } else if (panel.hidden) display(true);
    focusFile();
  };
  document.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    if (!button?.isConnected) return;
    if (snapshots.has(button)) {
      openTab(button);
      return;
    }
    const path = referencePath(button);
    if (path === undefined) return;
    const id = project();
    const current = chat();
    if (!id || current?.project !== id || (!current.body.contains(button) && !mentions?.owns(button))) return;
    owner?.setAttribute("aria-expanded", "false");
    if (browser.active() !== id) browser.release();
    owner = button;
    browser.start(id, path);
    display(true);
    focusFile();
  });

  // Dropping a file, sending a draft and changing chats all detach the
  // original control. Release the viewer's copy at the same time.
  return {
    toggle,
    reopen() {
      const current = chat();
      const history = current && closed.get(current);
      if (!history?.length) return;
      const buttons = Array.from(main.querySelectorAll<HTMLButtonElement>(".open-file"));
      while (history.length) {
        const file = history.pop()?.deref();
        if (!file || (owner && snapshots.get(owner) === file && !panel.hidden)) continue;
        const button = buttons.find(item => snapshots.get(item) === file);
        if (button) {
          openTab(button);
          break;
        }
      }
    },
    sync() {
      const current = chat();
      mentions?.sync(current?.project ? current : undefined);
      if ((owner && !owner.isConnected) || (browser.active() && browser.active() !== project())) closeTab(false);
      trigger.hidden = !owner && !project();
    },
    leaveProject() { if (browser.active()) closeTab(false); },
    revealChat() { if (main.inert) collapse(); },
    searchTarget: () => !panel.hidden && !browser.control() && (focused || main.inert) ? content() : undefined,
  };
}

function fileOptions(
  panel: HTMLElement, source: HTMLElement, preview: HTMLElement, chat: CurrentChat, clearView: () => void,
  workspace: ProjectPanel,
) {
  const trigger = panel.querySelector<HTMLButtonElement>("#file-options");
  const notice = panel.querySelector<HTMLElement>('[role="status"]');
  const menu = panel.querySelector<HTMLElement>("#file-menu");
  const copy = menu?.querySelector<HTMLButtonElement>('[role="menuitem"]');
  const rich = menu?.querySelector<HTMLButtonElement>("#rich-preview");
  const wrap = menu?.querySelector<HTMLButtonElement>("#file-wrap");
  const use = menu?.querySelector<HTMLButtonElement>("#use-project-instructions");
  if (!trigger || !notice || !menu || !wrap || !copy || !rich || !use) throw new Error("Missing file viewer options");
  const clipboard = copyNotice(notice);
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
    setRich(preview.hidden === true);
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
  return (file?: Snapshot, path?: string) => {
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
  };
}

function projectBrowser(
  panel: HTMLElement, title: HTMLElement, workspace: ProjectPanel,
  showFile: (file?: Snapshot, path?: string) => void, content: () => HTMLElement,
) {
  const { files } = workspace;
  const back = panel.querySelector<HTMLButtonElement>("#back-to-files");
  const reveal = panel.querySelector<HTMLButtonElement>("#reveal-in-tree");
  const tree = panel.querySelector<HTMLElement>("#project-files");
  const status = panel.querySelector<HTMLElement>("#file-loading");
  if (!back || !reveal || !tree || !status) throw new Error("Missing Files panel");
  let project: string | undefined;
  let browser: ReturnType<typeof projectTree> | undefined;
  let request: object | undefined;

  const control = () => {
    if (!tree.hidden) return tree.querySelector<HTMLElement>('[tabindex="0"]:not([hidden] *)') ?? tree.querySelector("input");
    if (!status.hidden) return back;
    return undefined;
  };
  const reset = () => {
    request = undefined;
    status.hidden = back.hidden = reveal.hidden = true;
    reveal.onclick = null;
    status.textContent = "";
    title.removeAttribute("title");
    showFile();
  };
  const browse = (id: string) => {
    reset();
    title.textContent = "Files";
    tree.hidden = false;
    // Opening a sent reference needs only the chosen file. List the root
    // when the user asks to browse, retaining any expanded folders.
    return browser ??= projectTree(
      tree, path => files.list(id, path), workspace.search(id), path => { void open(id, path); },
      path => {
        if (!panel.hidden && !tree.hidden && id === workspace.project()) workspace.addToChat(path);
      },
    );
  };
  back.onclick = () => {
    if (!project) return;
    browse(project);
    control()?.focus({ preventScroll: true });
  };
  const open = async (id: string, path: string) => {
    reset();
    const current = {};
    request = current;
    tree.hidden = true;
    back.hidden = status.hidden = false;
    const name = path.slice(path.lastIndexOf("/") + 1);
    title.textContent = name;
    title.title = path;
    status.textContent = "Loading…";
    back.focus();
    try {
      const text = await files.preview(id, path);
      if (request !== current) return;
      status.textContent = "";
      status.hidden = true;
      showFile({ name, text }, path);
      reveal.hidden = false;
      reveal.onclick = () => {
        if (request === current && !panel.hidden && workspace.project() === id) void browse(id).reveal(path);
      };
      if (!panel.hidden && document.activeElement === back) content().focus({ preventScroll: true });
    } catch (error) {
      if (request === current) status.textContent = error instanceof Error ? error.message : "Unable to preview this file.";
    }
  };
  return {
    active: () => project,
    control,
    start(id: string, path?: string) {
      project = id;
      if (path === undefined) browse(id);
      else void open(id, path);
    },
    release() {
      if (!project) return;
      project = undefined;
      browser?.dispose();
      browser = undefined;
      tree.hidden = true;
      reset();
      files.cancel();
    },
  };
}
