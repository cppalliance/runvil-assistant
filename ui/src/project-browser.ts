import type { FileSearch } from "./file-search";
import type { projectFiles } from "./project-files";
import { projectTree } from "./project-tree";

export type ProjectWorkspace = {
  files: Pick<ReturnType<typeof projectFiles>, "list" | "preview" | "cancel">;
  search: (project: string) => FileSearch;
  project: () => string | null;
  addToChat: (path: string) => void;
};

type View = {
  showFile: (file?: { name: string; text: string }, path?: string) => void;
  showImage: (image: HTMLImageElement) => void;
  content: () => HTMLElement;
  onBrowse: () => void;
};

export function projectBrowser(panel: HTMLElement, title: HTMLElement, workspace: ProjectWorkspace, view: View): {
  active: () => string | undefined;
  control: () => HTMLElement | undefined;
  start: (id: string, path?: string) => void;
  release: () => void;
} {
  const { content, showFile } = view;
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
    if (!tree.hidden) return tree.querySelector<HTMLElement>('[tabindex="0"]:not([hidden] *)') ?? tree.querySelector("input") ?? undefined;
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
    view.onBrowse();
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
      const file = await files.preview(id, path);
      if (request !== current) return;
      if (file.kind === "image") {
        const image = new Image();
        image.alt = name;
        image.src = file.data;
        try { await image.decode(); }
        catch { throw new Error("This image could not be decoded. Try another PNG or JPEG file."); }
        // Navigation can change while the browser decodes a valid response.
        if (request !== current) return;
        view.showImage(image);
      } else showFile({ name, text: file.text }, path);
      status.textContent = "";
      status.hidden = true;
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
