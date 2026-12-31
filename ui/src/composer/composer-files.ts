// Scope: Coordinator wiring composer attachments, quotes, image preview/order, file viewer, @ mentions, and MCP/plugin pickers.
// Excludes: Core prompt submission/queue editing (composer.ts) and leaf attachment, file-viewer, or model-picker implementations.
import { fileList, fileTransfers, pastedText, read, type Selection } from "./attachment";
import { attachmentUndo } from "./attachment-undo";
import { imagePreview } from "./image-preview";
import { imageOrder } from "./image-order";
import { fileViewer } from "../files/file-viewer";
import { projectFiles } from "../files/project-files";
import { fileSearch } from "../files/file-search";
import { projectInstructions } from "../files/project-instructions";
import { mcpPicker } from "../models/mcp";
import { pluginPicker } from "../models/plugin-picker";
import { pluginBrowser } from "../models/plugin-browser";
import { fileMentions, insertProjectMention } from "../files/file-mentions";
import { quoteSelection, quoteList } from "./quotes";
import { element } from "../shell/element";
import type { Chat, Workspace } from "../chats/chat";
import type { findInView } from "../transcript/find";
import type { ComposerActions } from "./composer-actions";
import type { Command, Event, InstalledPlugin } from "../protocol";

type FileEvent = Extract<Event, { kind: "mcpServers" | "fileMatches" | "folder" | "filePreview" | "pluginDetails" }>;

export function composerFiles(
  state: Workspace,
  prompt: HTMLTextAreaElement,
  transcript: HTMLElement,
  find: ReturnType<typeof findInView>,
  { actions, ensureChat, transmit, refresh, remember, visibilityChanged }: {
    actions: () => ComposerActions;
    ensureChat: () => Chat;
    transmit: (command: Command) => boolean;
    refresh: () => void;
    remember: () => void;
    visibilityChanged: () => void;
  },
): {
  viewer: ReturnType<typeof fileViewer>;
  configure: (plugins: InstalledPlugin[]) => void;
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
  const showInstructions = projectInstructions(canEdit, () => {
    if (state.active) delete state.active.instructions;
    refresh();
    prompt.focus();
  });
  const viewer = fileViewer(panel, () => state.active, find, clearSelection, {
    files: filesPanel,
    search: filenames.inProject,
    project: () => state.project,
    addToChat(path) {
      if (!actions().writable) return;
      viewer.revealChat();
      insertProjectMention(prompt, path);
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

  // Only a fresh, explicit submission can use this selection. It is never
  // persisted, inherited by a queued turn or restored on a failed turn.
  const mcp = mcpPicker(name => {
    if (!state.online || !actions().canShare) return;
    if (name) {
      ensureChat().mcp = name;
    } else if (state.active) delete state.active.mcp;
    refresh();
  }, id => transmit({ kind: "listMcpServers", id }));
  const choosePlugins = (selection: string[] | null) => {
    if (!state.online || !actions().writable) return;
    ensureChat().plugins = selection;
    refresh();
    remember();
  };
  const plugins = pluginPicker(choosePlugins);
  const browser = pluginBrowser(choosePlugins, transmit);

  attach.onclick = () => { fileInput.click(); };
  fileInput.onchange = () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = "";
    addFiles(files);
  };
  fileTransfers(prompt, element("drop-target", HTMLElement), addFiles, attachPaste);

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
    configure(available) {
      plugins.configure(available);
      browser.configure(available);
    },
    sync(available) {
      const { active, online } = state;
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
      mcp.sync(editing ? null : active?.mcp ?? null, online && available.canShare);
      plugins.sync(active?.plugins ?? null, online && available.writable);
      browser.sync(active?.plugins ?? null, online, available.writable);
      showInstructions(editing ? null : active?.instructions?.path ?? null);
    },
    leave(changed) {
      if (changed) removedAttachment.clear();
      mcp.close();
      plugins.close();
      browser.close();
      if (changed) viewer.leaveProject();
      mentions.dismiss();
      clearImageCopy();
      clearSelection();
    },
    receive(event) {
      if (event.kind === "pluginDetails") browser.receive(event);
      else if (event.kind === "mcpServers") mcp.receive(event.id, event.servers);
      else if (event.kind === "fileMatches") filenames.receive(event.id, event.paths);
      else filesPanel.receive(event);
    },
    disconnected() {
      filesPanel.cancel();
      mcp.close();
      plugins.close();
      browser.close();
      mentions.dismiss();
      filenames.interrupt();
    },
  };
}
