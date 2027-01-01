// Scope: Coordinator wiring composer attachments, quotes, image preview/order, file viewer, @ mentions, and #project-instructions chip.
// Excludes: Prompt submission/queue editing (composer.ts), MCP/plugin pickers (models/model-controls.ts), and leaf attachment or file-viewer implementations.
import { fileList, fileTransfers, pastedText, read, type Selection } from "./attachment";
import { attachmentUndo } from "./attachment-undo";
import { imagePreview } from "./image-preview";
import { imageOrder } from "./image-copy";
import { fileViewer } from "../files/file-viewer";
import { projectFiles } from "../files/project-files";
import { fileSearch } from "../files/file-search";
import { fileMentions, insertProjectMentions } from "../files/file-mentions";
import { quoteSelection, quoteList } from "./quotes";
import { element } from "../shell/element";
import type { Chat, Workspace } from "../chats/chat";
import type { findInView } from "../transcript/find";
import type { ComposerActions } from "./composer-actions";
import type { Command, Event } from "../protocol";

type FileEvent = Extract<Event, { kind: "fileMatches" | "folder" | "filePreview" }>;

function projectInstructions(
  prompt: HTMLTextAreaElement,
  canEdit: () => boolean,
  remove: () => void,
): (path: string | null) => void {
  const chip = document.getElementById("project-instructions");
  const name = chip?.querySelector("bdi");
  const button = chip?.querySelector("button");
  if (!chip || !name || !button) {
    throw new Error("Missing project instructions controls");
  }

  button.onclick = () => {
    if (!canEdit()) return;
    remove();
    prompt.focus();
  };

  return path => {
    button.disabled = !canEdit();
    if (name.title === (path ?? "")) return;
    chip.hidden = path === null;
    name.title = path ?? "";
    name.textContent = path?.slice(path.lastIndexOf("/") + 1) ?? "";
  };
}

export function composerFiles(
  state: Workspace,
  prompt: HTMLTextAreaElement,
  transcript: HTMLElement,
  find: ReturnType<typeof findInView>,
  { actions, ensureChat, transmit, refresh, visibilityChanged }: {
    actions: () => ComposerActions;
    ensureChat: () => Chat;
    transmit: (command: Command) => boolean;
    refresh: () => void;
    visibilityChanged: () => void;
  },
): {
  viewer: ReturnType<typeof fileViewer>;
  attachPaste: (text: string) => boolean;
  clearAttachmentUndo: () => void;
  dismissMentions: () => void;
  sync: (available: ComposerActions) => void;
  leave: (changed: boolean) => void;
  receive: (event: FileEvent) => void;
  disconnected: () => void;
} {
  const attach = element("attach", HTMLButtonElement);
  const fileInput = element("source", HTMLInputElement);
  const selected = element("selected", HTMLElement);
  const quotes = element("quotes", HTMLElement);
  const panel = element("file-viewer", HTMLElement);
  const canEdit = () => actions().writable;
  const clearSelection = quoteSelection(transcript, panel, element("add-quote", HTMLButtonElement), canEdit, (text, input = prompt) => {
    const passages = [...(state.active?.quotes ?? []), text];
    if (passages.length > 8 || new TextEncoder().encode(passages.join("")).length > 65536) {
      input.setCustomValidity("Choose up to 8 passages totaling 64 KB or less.");
      input.reportValidity();
      return false;
    }
    prompt.setCustomValidity("");
    // A project preview can be the first action in a new chat.
    ensureChat().quotes = passages;
    refresh();
    viewer.revealChat();
    prompt.focus();
    return true;
  });
  const showQuotes = quoteList(quotes, canEdit, (expected, next) => {
    if (state.active?.quotes !== expected) return false;
    state.active.quotes = next;
    refresh();
    prompt.setCustomValidity("");
    prompt.focus();
    return true;
  });
  const filesPanel = projectFiles(command => transmit(command));
  const filenames = fileSearch(command => transmit(command));
  const showInstructions = projectInstructions(prompt, canEdit, () => {
    if (state.active) delete state.active.instructions;
    refresh();
  });
  const viewer = fileViewer(panel, () => state.active, find, clearSelection, {
    files: filesPanel,
    search: filenames.inProject,
    project: () => state.project,
    addToChat(paths, current) {
      const available = actions();
      if (!available.writable) return { kind: "blocked", message: available.problem || "This draft isn't editable." };
      let chat = state.active;
      const project = state.project;
      return insertProjectMentions(prompt, paths, {
        current: () => current() && state.active === chat && state.project === project && actions().writable,
        reveal: () => {
          viewer.revealChat();
          if (!current() || state.active !== chat || state.project !== project || !actions().writable) return;
          // Explicit Add may establish its draft after validation. Capture this
          // exact object before input notification, which also ensures a chat.
          chat = ensureChat();
        },
      });
    },
    canShare: () => !!state.project && actions().canShare,
    share(instructions) {
      ensureChat().instructions = instructions;
      refresh();
      viewer.revealChat();
      prompt.focus();
    },
  }, visibilityChanged);
  const removedAttachment = attachmentUndo(selected, prompt, {
    current: () => state.active, writable: canEdit, canUndo: () => canEdit() && actions().canAttach, refresh,
  });
  const showFiles = fileList(selected, element("remove-file", HTMLTemplateElement), prompt, canEdit, removedAttachment.change);
  const removeAll = document.createElement("button");
  removeAll.type = "button";
  removeAll.className = "attachment-remove-all";
  removeAll.textContent = "Remove all attachments";
  const clearImageCopy = imagePreview(element("image-preview", HTMLDialogElement), imageOrder(
    selected, () => state.active, () => canEdit() && actions().canAttach, removedAttachment.change,
  ));

  attach.onclick = () => { fileInput.click(); };
  fileInput.onchange = () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = "";
    addFiles(files);
  };
  const transfers = fileTransfers(prompt, element("drop-target", HTMLElement), {
    canAttach: () => actions().canAttach,
    add: addFiles,
    paste: attachPaste,
  });

  function attachPaste(text: string) {
    if (!actions().writable) return false;
    if (state.active?.selection && state.active.selection.kind !== "ready") return false;
    const files = state.active?.selection?.files ?? [];
    const paste = pastedText(files, text);
    if (!paste) return false;
    ensureChat().selection = { kind: "ready", files: [...files, paste] };
    refresh();
    return true;
  }

  function addFiles(files: File[]) {
    if (!files.length || !actions().canAttach) return;
    const chat = ensureChat();
    const reading: Selection = { kind: "reading", files: chat.selection?.files ?? [] };
    chat.selection = reading;
    refresh();
    prompt.focus();
    void read(reading.files, files).then(selection => {
      if (chat.selection !== reading) return;
      chat.selection = selection;
      if (chat === state.active) refresh();
    });
  }

  const mentions = fileMentions(
    prompt,
    element("file-mentions", HTMLElement),
    element("file-match", HTMLTemplateElement),
    () => state.project ? filenames.inProject(state.project) : undefined,
  );
  return {
    viewer,
    attachPaste,
    clearAttachmentUndo: removedAttachment.clear,
    dismissMentions: mentions.dismiss,
    sync(available) {
      transfers.sync();
      const { active } = state;
      if (!available.writable) clearSelection();
      showQuotes(active?.quotes);
      showFiles(active?.selection);
      const selection = active?.selection;
      if (active && selection?.kind === "ready" && selection.files.length >= 2) {
        removeAll.disabled = !available.writable;
        removeAll.onclick = () => {
          if (removeAll.isConnected && selected.contains(removeAll)) removedAttachment.removeAll(active, selection);
        };
        if (removeAll.parentElement !== selected) selected.append(removeAll);
      } else removeAll.remove();
      removedAttachment.sync();
      viewer.sync();
      attach.disabled = !available.canAttach;
      const editing = active?.queue.editing;
      showInstructions(editing ? null : active?.instructions?.path ?? null);
    },
    leave(changed) {
      if (changed) removedAttachment.clear();
      if (changed) viewer.leaveProject();
      mentions.dismiss();
      clearImageCopy();
      clearSelection();
    },
    receive(event) {
      if (event.kind === "fileMatches") filenames.receive(event.id, event.paths);
      else filesPanel.receive(event);
    },
    disconnected() {
      filesPanel.cancel();
      mentions.dismiss();
      filenames.interrupt();
    },
  };
}
