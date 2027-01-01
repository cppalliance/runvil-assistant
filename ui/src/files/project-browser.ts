// Scope: Active project session in #file-viewer, async /project/... text and image preview loading, #file-loading status, and #reveal-in-tree wiring.
// Excludes: #project-files directory tree and filter UI (project-tree.ts), socket RPC queue (project-files.ts), and viewer tab coordination (file-viewer.ts).
import type { AddReferencesResult } from "./file-mentions";
import type { FileSearch } from "./file-search";
import type { projectFiles } from "./project-files";
import { projectTree } from "./project-tree";

export type ProjectWorkspace = {
  files: Pick<ReturnType<typeof projectFiles>, "list" | "preview" | "cancel">;
  search: (project: string) => FileSearch;
  project: () => string | null;
  addToChat: (paths: readonly string[], current: () => boolean) => AddReferencesResult;
};

type View = {
  showFile: (file?: { name: string; text: string }, path?: string) => void;
  showImage: (image: HTMLImageElement) => void;
  content: () => HTMLElement;
  onBrowse: () => void;
  open: (project: string, path: string) => void;
};

export function projectBrowser(
  panel: HTMLElement,
  title: HTMLElement,
  workspace: ProjectWorkspace,
  view: View,
): {
  active: () => string | undefined;
  control: () => HTMLElement | undefined;
  search: () => void;
  start: (id: string, path?: string) => void;
  release: () => void;
} {
  const { content, showFile } = view;
  const { files } = workspace;
  const reveal = panel.querySelector<HTMLButtonElement>("#reveal-in-tree");
  const tree = panel.querySelector<HTMLElement>("#project-files");
  const status = panel.querySelector<HTMLElement>("#file-loading");
  const placeholder = panel.querySelector<HTMLElement>("#file-placeholder");
  if (!reveal || !tree || !status || !placeholder) throw new Error("Missing Files panel");
  let project: string | undefined;
  let browser: ReturnType<typeof projectTree> | undefined;
  let request: object | undefined;

  const control = () => {
    if (!status.hidden) return status;
    if (!request && !tree.hidden) return browser?.control();
    return undefined;
  };

  const reset = () => {
    request = undefined;
    status.hidden = reveal.hidden = placeholder.hidden = true;
    reveal.onclick = null;
    status.textContent = "";
    title.removeAttribute("title");
    showFile();
  };

  const browse = (id: string) => {
    tree.hidden = false;
    // The same tree, expanded folders, filter and scroll survive every preview.
    return browser ??= projectTree(
      tree,
      path => files.list(id, path),
      workspace.search(id),
      path => {
        view.open(id, path);
      },
      (paths, current) => {
        if (!panel.hidden && !tree.hidden && panel.checkVisibility() && !panel.closest("[inert]") && id === workspace.project()) {
          return workspace.addToChat(paths, () => current() && id === workspace.project());
        }
        return { kind: "blocked", message: "The project changed. Select the files again." };
      },
    );
  };

  const open = async (id: string, path: string) => {
    reset();
    const current = {};
    request = current;
    status.hidden = false;
    const name = path.slice(path.lastIndexOf("/") + 1);
    title.textContent = name;
    title.title = path;
    status.textContent = "Loading…";
    status.focus();
    try {
      const file = await files.preview(id, path);
      if (request !== current) return;
      if (file.kind === "image") {
        const image = new Image();
        image.alt = name;
        image.src = file.data;
        try {
          await image.decode();
        } catch {
          throw new Error("This image could not be decoded. Try another PNG or JPEG file.");
        }
        if (request !== current) return;
        view.showImage(image);
      } else {
        showFile({ name, text: file.text }, path);
      }
      const focus = document.activeElement === status;
      status.textContent = "";
      status.hidden = true;
      reveal.hidden = false;
      reveal.onclick = () => {
        if (request === current && !panel.hidden && workspace.project() === id) {
          view.onBrowse();
          void browse(id).reveal(path);
        }
      };
      if (!panel.hidden && focus) content().focus({ preventScroll: true });
    } catch (error) {
      if (request === current) {
        status.textContent = error instanceof Error ? error.message : "Unable to preview this file.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry preview";
        let consumed = false;
        retry.onclick = () => {
          if (consumed || request !== current || project !== id || workspace.project() !== id
            || !retry.isConnected || !status.contains(retry) || !retry.checkVisibility()
            || retry.closest("[inert]")) return;
          consumed = true;
          view.open(id, path);
        };
        retry.onkeydown = event => {
          if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing)) {
            event.preventDefault();
          }
        };
        status.append(" ", retry);
      }
    }
  };

  const release = () => {
    if (!project) return;
    project = undefined;
    browser?.dispose();
    browser = undefined;
    tree.hidden = true;
    reset();
    files.cancel();
  };

  return {
    active: () => project,
    control,
    search() {
      if (project === workspace.project() && !panel.hidden && !tree.hidden) {
        browser?.search();
      }
    },
    start(id: string, path?: string) {
      if (project !== id) release();
      project = id;
      browse(id);
      if (path === undefined) {
        reset();
        title.textContent = "Files";
        placeholder.hidden = false;
      } else {
        void open(id, path);
      }
    },
    release,
  };
}
