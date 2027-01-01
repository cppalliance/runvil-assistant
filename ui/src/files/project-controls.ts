// Scope: Sidebar project creation, rename/remove protocol commands, busy-turn guards, #remove-project dialog wiring, and workspace project reconciliation.
// Excludes: Sidebar project folder DOM and pinning (projects.ts), hover summary card (project-preview.ts), and chat list coordination (chats/chat-list.ts).
import type { Chat, Workspace } from "../chats/chat";
import { element } from "../shell/element";
import { pickProjectFolder, type PickProjectResult } from "../shell/project-picker";
import { projectPreview } from "./project-preview";
import { disableReferences } from "./project-reference";
import { projectGroups } from "./projects";
import type { Command, Project, ServerEvent } from "../protocol";
import { removalDialog } from "../chats/removal";
import { rememberProject } from "../turns/turn-recovery";
import type { ReadStates } from "../chats/read-state";

export type ProjectEvent = Extract<ServerEvent, { kind: "projectPicked" | "projectRenamed" | "projectRemoved" }>;

export type ProjectActions = {
  select: (chat?: Chat, project?: string | null, view?: "chat" | "preserve") => void;
  pending: (thread: string) => boolean;
  transmit: (command: Command) => boolean;
  dismissReferences: () => void;
  refresh: () => void;
  remember: () => void;
  readStates: Pick<ReadStates, "state" | "mark" | "captureRead" | "sync">;
};

export function projectControls(
  workspace: Workspace,
  actions: ProjectActions,
  recents: HTMLUListElement,
  showRecents: () => void,
  showPinned: () => void,
  pickFolder: () => Promise<PickProjectResult> = pickProjectFolder,
): {
  groups: ReturnType<typeof projectGroups>;
  openFolder: () => void;
  sync: (writable: boolean, showName: boolean) => void;
  refreshPreview: () => void;
  reconcile: (registered: Project[]) => void;
  receive: (event: ProjectEvent) => void;
  disconnected: () => void;
} {
  const add = element("add-project", HTMLButtonElement);
  const open = element("files-open-project", HTMLButtonElement);
  const panelStatus = element("files-project-status", HTMLElement);
  const name = element("project-name", HTMLElement);
  const warning = element("project-warning", HTMLElement);
  const preview = projectPreview(element("project-preview", HTMLElement), () => workspace.chats, renameProject);
  let picking = false;
  let pickerFailed = false;
  let pickAttempt = 0;

  function projectBusy(id: string) {
    return workspace.chats.some(chat => chat.project === id && actions.pending(chat.id));
  }

  function renameProject(id: string, nextName: string) {
    const busy = projectBusy(id);
    if (!busy && workspace.online && actions.transmit({ kind: "renameProject", id, name: nextName })) {
      warning.hidden = true;
      return;
    }
    warning.hidden = false;
    warning.textContent = busy
      ? "Finish or stop this project's running request before renaming it."
      : "Reconnect to rename this project.";
  }

  function openFolder() {
    if (add.disabled) return;
    warning.hidden = true;
    pickerFailed = false;
    picking = true;
    const attempt = ++pickAttempt;
    actions.refresh();
    void pickFolder().then(result => {
      if (attempt !== pickAttempt || !picking) return;
      if (result.kind === "picked") {
        if (!workspace.online || !actions.transmit({ kind: "addProject", path: result.path })) {
          picking = false;
          pickerFailed = false;
          actions.refresh();
        }
        return;
      }
      picking = false;
      pickerFailed = result.kind === "unavailable";
      warning.hidden = !pickerFailed;
      warning.textContent = pickerFailed ? "Couldn’t add project. Choose another folder." : "";
      actions.refresh();
    });
  }
  add.onclick = open.onclick = openFolder;

  const groups = projectGroups(
    element("projects", HTMLElement),
    element("pinned-projects", HTMLElement),
    element("folder", HTMLTemplateElement),
    {
      start: id => {
        actions.select(undefined, id);
      },
      requestRemoval: (id, label) => {
        removal.open(id, label);
      },
      preview: preview.track,
      unread: id =>
        actions.readStates.captureRead(
          workspace.chats.filter(chat => chat.project === id).map(chat => chat.id),
        ),
      onPin(movedToPinned) {
        if (movedToPinned) showPinned();
        actions.refresh();
        actions.remember();
      },
    },
  );

  function detach(id: string) {
    if (workspace.project === id) actions.dismissReferences();
    for (const chat of workspace.chats) {
      if (chat.project !== id) continue;
      chat.project = null;
      delete chat.instructions;
      disableReferences(chat.body);
    }
    groups.remove(id, recents);
    if (workspace.project === id) {
      workspace.project = null;
      rememberProject(null);
    }
    showRecents();
  }

  const removal = removalDialog(
    element("remove-project", HTMLDialogElement),
    id => {
      if (projectBusy(id)) return "Finish or stop this project's running request before removing it.";
      if (!workspace.online || !actions.transmit({ kind: "removeProject", id })) return "Reconnect and try again.";
      return null;
    },
    id => {
      detach(id);
      actions.refresh();
      actions.remember();
      element("prompt", HTMLTextAreaElement).focus();
    },
  );

  return {
    groups,
    openFolder,
    refreshPreview: preview.refresh,
    sync(writable, showName) {
      add.disabled = open.disabled = !workspace.online || picking || !writable;
      const message = !workspace.online
        ? "Reconnect to open a project."
        : picking
          ? "Choose a folder in the dialog."
          : pickerFailed
            ? "Couldn’t open project. Choose another folder."
            : "";
      panelStatus.textContent = message;
      panelStatus.hidden = !message;
      name.textContent = groups.find(workspace.project)?.name ?? "";
      name.hidden = !showName || !name.textContent;
      preview.refresh();
    },
    reconcile(registered) {
      for (const project of registered) {
        groups.add(project);
      }
      for (const id of groups.ids()) {
        if (!registered.some(project => project.id === id)) detach(id);
      }
    },
    receive(event) {
      if (event.kind === "projectRemoved") {
        removal.complete(event.id, event.removed);
        return;
      }
      if (event.kind === "projectRenamed") {
        warning.hidden = !!event.project;
        warning.textContent = event.project ? "" : "Failed to rename project. Choose a unique, readable name.";
        if (event.project) groups.add(event.project);
        actions.refresh();
        return;
      }
      picking = false;
      pickerFailed = event.failed;
      warning.hidden = !event.failed;
      warning.textContent = event.failed ? "Couldn’t add project. Choose another folder." : "";
      if (event.project) {
        groups.add(event.project);
        actions.select(undefined, event.project.id, "preserve");
      } else {
        actions.refresh();
      }
    },
    disconnected() {
      pickAttempt += 1;
      picking = false;
      removal.disconnected();
    },
  };
}
