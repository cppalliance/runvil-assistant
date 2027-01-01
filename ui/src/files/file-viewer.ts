// Scope: #file-viewer split/overlay/full-view coordinator, closed-tab reopen history, focus routing, and .open-file / .file-reference click handling.
// Excludes: Tab strip DOM (file-tabs.ts), project preview loading (project-browser.ts), viewer options menu (file-options.ts), go-to-line bar (go-to-line.ts), and pane resize handles (file-pane-resize.ts).
import { fileOptions, fileOrigin, type FileSharing } from "./file-options";
import { lookupSnapshot, type Snapshot } from "./file-snapshot";
import { draftMentions } from "../composer/draft-mentions";
import type { findInView } from "../transcript/find";
import { goToLine } from "./go-to-line";
import { projectBrowser, type ProjectWorkspace } from "./project-browser";
import { referencePath } from "./project-reference";
import { fileTabs } from "./file-tabs";
import { filePaneResize } from "./file-pane-resize";

// A text attachment always opens the exact snapshot shown on its chip.
// Never resolve the provider-facing path against the local machine.
type ProjectPanel = ProjectWorkspace & FileSharing;
type ViewerChat = { richPreview?: boolean; project: string | null; body: HTMLElement };
type CurrentChat = () => ViewerChat | undefined;
type ClosedTab =
  | { kind: "snapshot"; file: WeakRef<Snapshot> }
  | { kind: "project"; project: string; path: string };

export function fileViewer(
  panel: HTMLElement,
  chat: CurrentChat,
  find: Pick<ReturnType<typeof findInView>, "inFile" | "releaseFile" | "close">,
  clearSelection: () => void,
  workspace: ProjectPanel,
  visibilityChanged: () => void = () => {},
): {
  sync: () => void;
  leaveProject: () => void;
  searchTarget: () => HTMLElement | undefined;
  revealChat: () => void;
  toggle: () => boolean;
  reopen: () => void;
  fullView: () => void;
  search: () => void;
} {
  const strip = panel.querySelector<HTMLElement>("#file-tabs");
  const full = panel.querySelector<HTMLButtonElement>("#files-full-view");
  const title = panel.querySelector("h2");
  const close = panel.querySelector<HTMLButtonElement>(".close");
  const source = panel.querySelector<HTMLPreElement>(".file-source");
  const preview = panel.querySelector<HTMLElement>(".file-preview");
  const imagePanel = panel.querySelector<HTMLElement>("#project-image");
  const empty = panel.querySelector<HTMLElement>("#files-empty");
  const openProject = panel.querySelector<HTMLButtonElement>("#files-open-project");
  const placeholder = panel.querySelector<HTMLElement>("#file-placeholder");
  const previewPane = panel.querySelector<HTMLElement>("#file-preview-pane");
  const tree = panel.querySelector<HTMLElement>("#project-files");
  const main = document.querySelector("main");
  const sidebar = document.getElementById("sidebar");
  const trigger = document.getElementById("toggle-panel");
  const prompt = document.querySelector<HTMLTextAreaElement>("#prompt");
  const mentions = prompt && draftMentions(prompt);
  if (
    !strip || !full || !title || !close || !source || !preview || !imagePanel
    || !empty || !openProject || !placeholder || !previewPane || !tree || !main || !sidebar || !trigger
  ) {
    throw new Error("Missing file viewer");
  }
  const resize = filePaneResize(panel);
  const clearLine = goToLine(panel, source, find);
  const clearView = () => {
    panel.querySelector<HTMLElement>("#project-files :popover-open")?.hidePopover();
    clearLine();
    find.releaseFile();
    clearSelection();
  };
  const { project } = workspace;
  const origin = fileOrigin(() => tabs.current(), chat, find.close, () => {
    if (main.inert) collapse();
  });
  const renderFile = fileOptions(panel, source, preview, chat, clearView, workspace, () => tabs.current(), origin);
  const showFile = (file?: Snapshot, path?: string) => {
    empty.hidden = imagePanel.hidden = placeholder.hidden = true;
    imagePanel.replaceChildren();
    renderFile(file, path);
  };
  const content = () => (!imagePanel.hidden ? imagePanel : source.hidden ? preview : source);
  let owner: HTMLButtonElement | undefined;
  let returnTo: HTMLElement = trigger;

  function unlink() {
    owner?.setAttribute("aria-expanded", "false");
    owner = undefined;
  }

  function link(button: HTMLButtonElement) {
    unlink();
    owner = returnTo = button;
    button.setAttribute("aria-expanded", String(!panel.hidden));
  }

  const browser = projectBrowser(panel, title, workspace, {
    showFile,
    content,
    onBrowse: unlink,
    open: (projectId, path) => {
      tabs.open({ kind: "project", project: projectId, path });
    },
    showImage(image) {
      showFile();
      imagePanel.append(image);
      imagePanel.hidden = false;
    },
  });

  const focusFile = () => {
    const target = !empty.hidden
      ? (openProject.disabled ? empty : openProject)
      : owner && lookupSnapshot(owner)
        ? content()
        : browser.control() ?? content();
    target.focus({ preventScroll: true });
  };

  // Opening the Edit menu temporarily moves focus out of either pane.
  let focused = false;
  let previewFocused = true;
  panel.addEventListener("focusin", event => {
    focused = true;
    if (event.target instanceof Node) {
      if (tree.contains(event.target)) previewFocused = false;
      else if (previewPane.contains(event.target)) previewFocused = true;
    }
  });
  main.addEventListener("focusin", () => {
    focused = false;
  });
  sidebar.addEventListener("focusin", () => {
    focused = false;
  });
  // Selection changes rebuild all draft chips. Match the original snapshot,
  // never a filename or path. History must not keep removed files alive.
  const closed = new WeakMap<ViewerChat, ClosedTab[]>();

  const layout = () => {
    const starting = document.body.hasAttribute("data-starting");
    const active = document.activeElement;
    const width = document.documentElement.clientWidth;
    const sidebarWidth = sidebar.getBoundingClientRect().width;
    const overlay = width < (sidebarWidth > 0 ? 960 : 720) || width - sidebarWidth < 640;
    if (overlay) panel.dataset.overlay = "";
    else delete panel.dataset.overlay;
    resize.sync();
    // Canceling a divider drag can restore its original focus before the
    // new mode makes that destination inert.
    const resizedActive = document.activeElement;
    main.inert = starting || (!panel.hidden && (overlay || panel.dataset.fullView !== undefined));
    sidebar.inert = starting || !!sidebar.hidden || (overlay && !panel.hidden);
    const unavailable = (node: Element | null) => (main.inert && main.contains(node))
      || (sidebar.inert && sidebar.contains(node))
      || (!panel.hidden && node instanceof HTMLElement && panel.contains(node) && !!node.closest("[hidden], [inert]"));
    if (!starting && !panel.hidden && (unavailable(active) || unavailable(resizedActive))) focusFile();
    visibilityChanged();
  };
  const layoutObserver = new ResizeObserver(layout);
  layoutObserver.observe(document.documentElement);
  layoutObserver.observe(sidebar);
  if (document.body.hasAttribute("data-starting")) {
    // Startup releases its isolation once. Reapply the current pane policy
    // even when the handoff changes no observed layout dimensions.
    const startupObserver = new MutationObserver(() => {
      if (document.body.hasAttribute("data-starting")) return;
      startupObserver.disconnect();
      layout();
    });
    startupObserver.observe(document.body, { attributes: true, attributeFilter: ["data-starting"] });
  }

  const display = (visible: boolean) => {
    panel.hidden = !visible;
    trigger.setAttribute("aria-pressed", String(visible));
    owner?.setAttribute("aria-expanded", String(visible));
    layout();
  };

  const setFull = (enabled: boolean) => {
    if (enabled) panel.dataset.fullView = "";
    else delete panel.dataset.fullView;
    full.ariaLabel = full.title = enabled ? "Exit full view" : "Enter full view";
    full.ariaPressed = String(enabled);
  };

  const closeView = (restore: boolean) => {
    tabs.clear();
    setFull(false);
    browser.release();
    showFile();
    title.textContent = "";
    unlink();
    display(false);
    if (restore) returnTo.focus({ preventScroll: true });
    returnTo = trigger;
  };

  const tabs = fileTabs(strip, {
    activate(tab) {
      unlink();
      if (tab.kind === "project") {
        browser.start(tab.project, tab.path);
      } else {
        const id = project();
        if (id) browser.start(id);
        else browser.release();
        link(tab.owner);
        title.textContent = tab.file.name;
        showFile(tab.file);
      }
      display(true);
      focusFile();
    },
    closed(tab) {
      const current = chat();
      if (!current) return;
      const history = closed.get(current) ?? [];
      history.push(tab.kind === "snapshot" ? { kind: "snapshot", file: new WeakRef(tab.file) } : tab);
      closed.set(current, history.slice(-25));
    },
    empty: () => {
      closeView(true);
    },
  });

  // Temporarily hiding a tab keeps its DOM, including the scroll offsets.
  const collapse = () => {
    const restore = panel.contains(document.activeElement);
    clearView();
    display(false);
    if (restore) returnTo.focus({ preventScroll: true });
  };

  const toggle = () => {
    if (!owner && !browser.active() && empty.hidden) {
      const id = project();
      if (id) {
        browser.start(id);
      } else {
        showFile();
        title.textContent = "Files";
        empty.hidden = false;
      }
      display(true);
      focusFile();
      return true;
    }
    if (panel.hidden) display(true);
    else collapse();
    return true;
  };

  const fullView = () => {
    const enabled = panel.hidden === true || panel.dataset.fullView === undefined;
    if (panel.hidden) toggle();
    setFull(enabled);
    layout();
  };

  full.onclick = fullView;
  trigger.onclick = toggle;
  close.onclick = () => {
    tabs.close();
  };

  panel.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented || panel.querySelector(":popover-open")) return;
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab") {
      // A menu may already have closed on Tab before this event bubbles here.
      if (panel.hidden || (event.target instanceof Element && event.target.closest("[popover], dialog"))) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) tabs.selectAdjacent(event.shiftKey ? "previous" : "next");
      return;
    }
    const shortcut = event.ctrlKey
      && !event.metaKey
      && !event.shiftKey
      && !event.altKey
      && (event.code === "KeyW" || event.key === "F4");
    if (!shortcut && (event.key !== "Escape" || find.inFile())) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) tabs.close();
  };

  const openTab = (button: HTMLButtonElement) => {
    const file = lookupSnapshot(button);
    if (!file) return;
    tabs.open({ kind: "snapshot", file, owner: button });
  };

  document.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    if (!button?.isConnected) return;
    if (lookupSnapshot(button)) {
      openTab(button);
      return;
    }
    const path = referencePath(button);
    if (path === undefined) return;
    const id = project();
    const current = chat();
    if (!id || current?.project !== id || (!current.body.contains(button) && !mentions?.owns(button))) return;
    returnTo = button;
    tabs.open({ kind: "project", project: id, path });
  });

  return {
    toggle,
    fullView,
    search() {
      if (panel.hidden) toggle();
      const id = project();
      if (id) {
        if (browser.active() !== id) browser.start(id);
        browser.search();
      } else {
        focusFile();
      }
    },
    reopen() {
      const current = chat();
      const history = current && closed.get(current);
      if (!history?.length) return;
      const buttons = Array.from(main.querySelectorAll<HTMLButtonElement>(".open-file"));
      while (history.length) {
        const previous = history.pop();
        if (previous?.kind === "project") {
          if (previous.project !== project()) continue;
          tabs.open(previous);
          break;
        }
        const file = previous?.file.deref();
        if (!file || (owner && lookupSnapshot(owner) === file && !panel.hidden)) continue;
        const button = buttons.find(item => lookupSnapshot(item) === file);
        if (button) {
          openTab(button);
          break;
        }
      }
    },
    sync() {
      const current = chat();
      mentions?.sync(current?.project ? current : undefined);
      if (!returnTo.isConnected) returnTo = trigger;
      if (browser.active() && browser.active() !== project()) closeView(false);
      const buttons = Array.from(main.querySelectorAll<HTMLButtonElement>(".open-file"));
      tabs.retain(tab => {
        if (tab.kind === "project") return tab.project === project();
        const button = buttons.find(item => lookupSnapshot(item) === tab.file);
        if (!button) return false;
        tab.owner = button;
        if (tabs.current() === tab && owner !== button) link(button);
        return true;
      });
      const id = project();
      if (!empty.hidden && id) {
        browser.start(id);
        if (!panel.hidden) {
          layout();
          focusFile();
        }
      }
    },
    leaveProject() {
      if (browser.active() || tabs.current()) closeView(false);
    },
    revealChat() {
      if (main.inert) collapse();
    },
    searchTarget: () =>
      !panel.hidden
      && empty.hidden
      && imagePanel.hidden
      && content().checkVisibility()
      && previewFocused
      && (focused || main.inert)
        ? content()
        : undefined,
  };
}
