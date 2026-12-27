import { fileList, fileTransfers, pastedText, read, restoredFile } from "./attachment";
import { imagePreview } from "./image-preview";
import { fileViewer } from "./file-viewer";
import { projectFiles } from "./project-files";
import { fileSearch } from "./file-search";
import { projectInstructions } from "./project-instructions";
import { mcpPicker } from "./mcp";
import { fileMentions, insertProjectMention } from "./file-mentions";
import { disableReferences } from "./project-reference";
import { referenceMenu } from "./reference-menu";
import { FollowUps, queueView } from "./follow-ups";
import type { Outgoing, QueuedMessage } from "./follow-ups";
import { PromptHistory } from "./prompt-history";
import { projectGroups } from "./projects";
import { chatNumbers } from "./chat-numbers";
import { projectPreview } from "./project-preview";
import { desktopMenus } from "./menus";
import { titlebar } from "./titlebar";
import type { Selection } from "./attachment";
import type { Draft, Drafts, Instructions, QueuedText, RestoredTurn, TurnInput, TurnKey } from "./protocol";
import { interruptedStop, interruptedTurn, rememberProject, rememberStop, rememberTurn, selectedProject } from "./turn-recovery";
import { connect } from "./connection";
import type { Offline } from "./connection";
import { removalDialog } from "./removal";
import { modelCatalog } from "./model-catalog";
import { effortPicker } from "./effort";
import { recentModels } from "./recent-models";
import { answerActions, chatClipboard } from "./clipboard";
import { conversationMarkdown } from "./conversation-copy";
import { renderMarkdown } from "./markdown";
import { chatSearch } from "./search";
import { findInView } from "./find";
import { messageNavigation } from "./message-navigation";
import { quoteSelection, quoteChip } from "./quotes";
import { sidebarOptions } from "./sections";
import { windowAppearance } from "./appearance";
import { chatMenu, markUnread, renameDialog, sectionActivity, sidebarRow } from "./sidebar";
import type { ChatActions } from "./sidebar";
import type { Event, Reply, Resume } from "./protocol";
import { duration, turn } from "./transcript";
import { contextMeter, reportedUsage } from "./context";
import type { Usage } from "./context";

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`Missing ${id}`);
  return node;
}

const prompt = element("prompt", HTMLTextAreaElement);
const toggle = element("toggle", HTMLButtonElement);
const sidebar = element("sidebar", HTMLElement);
chatNumbers(sidebar);
const showSectionActivity = sectionActivity();
const addProject = element("add-project", HTMLButtonElement);
const projectName = element("project-name", HTMLElement);
const projectWarning = element("project-warning", HTMLElement);
const preview = projectPreview(element("project-preview", HTMLElement), () => allChats, renameProject);
const projects = projectGroups(
  element("projects", HTMLElement),
  element("pinned-projects", HTMLElement),
  element("folder", HTMLTemplateElement),
  {
    start: id => { select(undefined, id); },
    requestRemoval: (id, name) => { removeProject.open(id, name); },
    preview: preview.track,
    unread: id => allChats.filter(chat => chat.project === id && chat.button.classList.contains("unread"))
      .map(chat => chat.button),
    onPin(movedToPinned) {
      if (movedToPinned && pinned.hidden) pinnedHeading.click();
      refresh();
      remember();
    },
  },
);
const chats = element("chats", HTMLUListElement);
const optionsMenu = element("sidebar-menu", HTMLElement);
const appearance = windowAppearance(
  element("pinned-group", HTMLElement), element("project-group", HTMLElement), remember,
);
sidebarOptions(
  element("sidebar-options", HTMLButtonElement), optionsMenu, element("sections-menu", HTMLElement), appearance.changed,
);
const pinnedHeading = element("pinned-heading", HTMLButtonElement);
const pinned = element("pinned", HTMLElement);
const pinnedChats = element("pinned-chats", HTMLUListElement);
const create = element("create", HTMLButtonElement);
const searchButton = element("search", HTMLButtonElement);
const shortcuts = element("shortcuts", HTMLElement);
const brand = element("brand", HTMLElement);
const primaryActions = element("primary", HTMLElement);
const current = element("current", HTMLButtonElement);
const currentTitle = element("current-title", HTMLElement);
const recents = element("recents", HTMLButtonElement);
const previousChat = element("previous", HTMLButtonElement);
const nextChat = element("next", HTMLButtonElement);
const narrow = matchMedia("(width < 720px)");

void titlebar(element("window-controls", HTMLElement)).catch(() => {
  // This host keeps the native title bar if the replacement is unavailable.
});

function setSidebar(open: boolean) {
  if (!open) optionsMenu.hidePopover();
  sidebar.hidden = !open;
  if (open) {
    primaryActions.append(create);
    brand.append(searchButton);
  } else {
    shortcuts.append(create, searchButton);
  }
  toggle.setAttribute("aria-expanded", String(open));
  toggle.title = open ? "Hide sidebar" : "Show sidebar";
  toggle.setAttribute("aria-label", toggle.title);
}

setSidebar(!narrow.matches);
toggle.onclick = () => { setSidebar(sidebar.hidden === true); };
narrow.onchange = () => { setSidebar(!narrow.matches); };
function collapsible(heading: HTMLButtonElement, list: HTMLElement) {
  heading.onclick = () => {
    list.hidden = !list.hidden;
    heading.setAttribute("aria-expanded", String(!list.hidden));
    if (pending) showSectionActivity(pending.chat.button, pending.view.activity.approval?.ariaLabel ?? null);
  };
}
collapsible(recents, chats);
collapsible(pinnedHeading, pinned);
previousChat.onclick = () => { moveInSidebar(true); };
nextChat.onclick = () => { moveInSidebar(false); };

const transcript = element("transcript", HTMLElement);
const clipboard = chatClipboard(transcript, element("copy-notice", HTMLElement));
const dismissReferenceMenu = referenceMenu(transcript, clipboard.path);
const messages = messageNavigation(transcript, element("message-nav", HTMLElement));
const find = findInView(element("find", HTMLElement), transcript, prompt);
function openFind() {
  if (narrow.matches) setSidebar(false);
  find.open(viewer.searchTarget());
}
const latest = element("latest", HTMLButtonElement);
const send = element("send", HTMLButtonElement);
const queue = element("queue", HTMLButtonElement);
const showQueue = queueView(
  element("follow-ups", HTMLElement), element("follow-up", HTMLTemplateElement), prompt,
  {
    refresh: refreshFollowUps, canEdit: canEditQueued, edit: editQueued, steer: steerQueued,
    resume() {
      if (active && online && !pending) {
        nextFollowUp(active, true);
        prompt.focus();
      }
    },
  },
);
const retry = element("retry", HTMLButtonElement);
const status = element("connection", HTMLElement);
const approvalJump = document.createElement("button");
approvalJump.type = "button";
approvalJump.className = "approval-jump";
approvalJump.setAttribute("aria-keyshortcuts", "Control+Alt+A");
approvalJump.onclick = () => {
  if (approvalJump.isConnected && pending?.view.activity.approval) select(pending.chat);
};
const attach = element("attach", HTMLButtonElement);
const fileInput = element("source", HTMLInputElement);
const selected = element("selected", HTMLElement);
const quotes = element("quotes", HTMLElement);
const panel = element("file-viewer", HTMLElement);
const clearSelection = quoteSelection(transcript, panel, element("add-quote", HTMLButtonElement), (text, input = prompt) => {
  const passages = [...(active?.quotes ?? []), text];
  if (passages.length > 8 || new TextEncoder().encode(passages.join("")).length > 65536) {
    input.setCustomValidity("Choose up to 8 passages totaling 64 KB or less.");
    input.reportValidity();
    return false;
  }
  prompt.setCustomValidity("");
  // A project preview can be the first action in a new chat.
  if (!active) {
    active = addChat();
    refresh();
  }
  active.quotes = passages;
  showQuotes();
  viewer.revealChat();
  prompt.focus();
  return true;
});
function showQuotes() {
  quotes.replaceChildren();
  quotes.hidden = !active?.quotes.length;
  if (!active?.quotes.length) return;
  const chat = active;
  quotes.append(quoteChip(chat.quotes, () => {
    chat.quotes = [];
    showQuotes();
    prompt.setCustomValidity("");
    prompt.focus();
  }));
}
const clearImageCopy = imagePreview(element("image-preview", HTMLDialogElement));
const filesPanel = projectFiles(command => transmit(command));
const filenames = fileSearch(command => transmit(command));
const showInstructions = projectInstructions(() => {
  if (active) delete active.instructions;
  refresh();
  prompt.focus();
});
const viewer = fileViewer(panel, () => active, find, clearSelection, {
  files: filesPanel,
  search: filenames.inProject,
  project: () => activeProject,
  addToChat(path) {
    if (prompt.readOnly) return;
    viewer.revealChat();
    insertProjectMention(prompt, path);
  },
  canShare: () => !!activeProject && !prompt.readOnly && !pending && !active?.queue.editing,
  share(instructions) {
    active ??= addChat();
    active.instructions = instructions;
    refresh();
    viewer.revealChat();
    prompt.focus();
  },
});
const showFiles = fileList(selected, element("remove-file", HTMLTemplateElement), prompt, files => {
  if (!active) return;
  if (files.length) active.selection = { kind: "ready", files };
  else delete active.selection;
  refresh();
  prompt.focus();
});
const picker = element("picker", HTMLDialogElement);
const model = element("model", HTMLInputElement);
const choose = element("choose", HTMLButtonElement);
const modelName = element("model-name", HTMLElement);
const showContext = contextMeter(element("context", HTMLElement));
const rename = renameDialog(element("rename", HTMLDialogElement));
const catalog = modelCatalog(picker, command => transmit(command), useModel);

type Chat = {
  queue: FollowUps;
  history: PromptHistory;
  richPreview?: boolean;
  mcp?: string;
  instructions?: Instructions;
  quotes: string[];
  pinned: boolean;
  project: string | null;
  readonly id: string;
  title: string | null;
  text: string;
  model: string;
  effort: string | null;
  button: HTMLButtonElement;
  body: HTMLElement;
  scroll: number | null;
  selection?: Selection;
  usage?: Usage;
};

type Pending = Outgoing & {
  // An interrupted turn leaves the chat's last committed measurement intact.
  usage: Usage | undefined;
  model: string;
  effort: string | null;
  key: TurnKey;
  chat: Chat;
  view: ReturnType<typeof turn>;
  retryDraft?: boolean;
  rememberedFollowUp?: { text: string; queue: QueuedText[] };
  stopping?: "requested" | "replay" | "restored" | "retried";
  seen: number;
  replay?: Resume;
};

let active: Chat | undefined;
let activeProject: string | null = null;
let picking = false;

// Only a fresh, explicit submission can use this selection. It is never
// persisted, inherited by a queued turn or restored on a failed turn.
const mcp = mcpPicker(name => {
  if (!online || pending) return;
  if (name) {
    active ??= addChat();
    active.mcp = name;
  } else if (active) delete active.mcp;
  refresh();
}, id => transmit({ kind: "listMcpServers", id }));

function renameProject(id: string, name: string): void {
  const busy = !!pending;
  if (!busy && online && transmit({ kind: "renameProject", id, name })) {
    projectWarning.hidden = true;
    return;
  }
  projectWarning.hidden = false;
  projectWarning.textContent = busy
    ? "Finish or stop the running request before renaming a project."
    : "Reconnect to rename this project.";
}

function openFolder() {
  if (addProject.disabled) return;
  projectWarning.hidden = true;
  picking = transmit({ kind: "addProject" });
  refresh();
}
addProject.onclick = openFolder;
let pending: Pending | undefined;
let online = false;
let offlineLabel = "Connecting…";
let defaultModel = "";
let saved: Partial<Record<string, string>> = {};
const recent = new Set<string>();
const choices = element("choices", HTMLElement);
const allChats: Chat[] = [];
const warning = element("draft-warning", HTMLElement);
let restored = false;
let writable = false;
let oversized = false;
let unsaved = false;

function draftWarning() {
  let message = "";
  if (!writable) message = "Drafts unavailable. This window will keep changes in memory.";
  else if (oversized) message = "Drafts are too large to save. Shorten or clear a draft.";
  else if (unsaved) message = "Couldn’t save drafts. Your next edit will retry. Copy any changes before closing.";
  if (warning.textContent === message) return;
  warning.hidden = !message;
  warning.textContent = message;
}

// Rust treats Next Line as whitespace. One blank row invalidates the saved queue.
function hasMessage(text: string): boolean {
  return /[^\s\u0085]/u.test(text);
}

function remember() {
  if (!online || !restored || !writable) return;
  const open = allChats.filter(chat => !chat.body.childElementCount && hasMessage(chat.text));
  const selected = active ? open.indexOf(active) : -1;
  const snapshot: Drafts = {
    appearance: appearance.read(projects.pinnedIds()),
    items: open.map(({ id, text, model, title, effort, project, pinned }) => ({ id, text, model, title, effort, project, pinned })),
    selected: selected === -1 ? null : selected,
  };
  oversized = new TextEncoder().encode(JSON.stringify(snapshot)).length > 760 * 1024;
  draftWarning();
  if (!oversized) transmit({ kind: "remember", drafts: snapshot });
}

function restore(savedDrafts: Drafts | null, reloaded?: Chat) {
  writable = savedDrafts !== null;
  draftWarning();
  if (!restored && savedDrafts) {
    appearance.restore(savedDrafts.appearance);
    projects.restorePins(savedDrafts.appearance.pinnedProjects);
    // Preserve text already entered while waiting for the first handshake.
    const current = active;
    // A first Send can reach Rust just before its draft update is lost.
    const recovered = savedDrafts.items.map(item => item.id === reloaded?.id ? reloaded : addChat(item));
    for (const id of projects.ids()) projects.find(id)?.refresh();
    const selection = savedDrafts.selected;
    const chat = current ?? reloaded ?? (selection === null ? undefined : recovered[selection]);
    const project = selectedProject();
    if (!chat && projects.find(project)) select(undefined, project);
    else select(chat);
  } else if (!active && reloaded) select(reloaded);
  restored = true;
  remember();
}

function markApproval(chat: Chat, approval: string | null) {
  // The completed reply may already have set an unread description.
  // Only clear a description owned by an outstanding approval.
  if (!approval && !chat.button.classList.contains("waiting")) return;
  chat.button.classList.toggle("waiting", !!approval);
  if (approval) {
    chat.button.title = approval + " (Ctrl+Alt+A)";
    chat.button.setAttribute("aria-description", approval);
    chat.button.setAttribute("aria-keyshortcuts", "Control+Alt+A");
  } else {
    chat.button.removeAttribute("title");
    chat.button.removeAttribute("aria-description");
    chat.button.removeAttribute("aria-keyshortcuts");
  }
}

const effortNotice = element("effort-notice", HTMLElement);
const effort = effortPicker(element("effort", HTMLSelectElement), model => transmit({ kind: "inspect", model }), level => {
  active ??= addChat();
  active.effort = level;
  remember();
  refresh();
});

function canStopFromEscape() {
  return online && pending !== undefined && pending.chat === active && !pending.stopping && !pending.view.activity.approval;
}

function refresh() {
  const index = active ? allChats.indexOf(active) : allChats.length;
  previousChat.disabled = index >= allChats.length - 1;
  nextChat.disabled = index <= 0;
  current.hidden = !active || (!active.title && !active.body.childElementCount);
  currentTitle.textContent = current.hidden ? "" : active?.button.textContent ?? "";
  addProject.disabled = !online || picking || !writable;
  projectName.textContent = projects.find(activeProject)?.name ?? "";
  projectName.hidden = !current.hidden || !projectName.textContent;
  const stopping = pending?.stopping !== undefined;
  const running = pending !== undefined && pending.chat === active;
  const action = running ? "Stop" : "Send";
  const shortcut = canStopFromEscape();
  send.title = shortcut ? "Stop (Esc)" : action;
  send.setAttribute("aria-label", action);
  if (shortcut) send.setAttribute("aria-keyshortcuts", "Escape");
  else send.removeAttribute("aria-keyshortcuts");
  send.classList.toggle("stop", running);
  const deleting = !!active && deletion.pending(active.id);
  prompt.readOnly = deleting;
  const selection = active?.selection;
  showFiles(selection);
  viewer.sync();
  attach.disabled = deleting || selection?.kind === "reading";
  const blocked = selection && selection.kind !== "ready";
  const editing = !!active?.queue.editing;
  const blank = !hasMessage(prompt.value);
  queue.hidden = !editing && (!running || stopping || blank || !!active?.queue.paused);
  queue.disabled = (!editing && !online) || !!blocked || blank;
  send.hidden = editing && !running;
  choose.disabled = deleting || running;
  mcp.sync(editing ? null : active?.mcp ?? null, online && !pending && !editing && !deleting);
  showInstructions(editing ? null : active?.instructions?.path ?? null);
  const selector = active?.model || defaultModel;
  modelName.textContent = selector || "Choose model";
  effort.show(online ? selector : "", active?.effort ?? null, running);
  // A new turn needs a confirmed choice. An in-flight turn keeps the
  // settings it started with, including while steering or stopping it.
  const problem = deleting ? "Deletion is unconfirmed. Reconnect or try deleting this chat again."
    : online && !running ? effort.problem(selector, active?.effort ?? null) : "";
  if (effortNotice.textContent !== problem) {
    effortNotice.textContent = problem;
    effortNotice.hidden = !problem;
  }
  showQueue(active?.queue, online && !pending && !problem, online && running && !stopping);
  send.disabled = !online || (pending ? !running || stopping : !!blocked || !!problem || blank);
  const usage = running ? pending?.usage : active?.usage;
  showContext(usage?.model === selector ? usage : undefined);
  const approval = pending?.view.activity.approval?.ariaLabel ?? null;
  if (pending) {
    markApproval(pending.chat, approval);
    pending.chat.button.classList.add("running");
  }
  showSectionActivity(pending?.chat.button, approval);
  preview.refresh();
  const elsewhere = online && pending && !running;
  if (elsewhere && approval) {
    const label = approval + " · Ctrl+Alt+A";
    if (approvalJump.textContent !== label) approvalJump.textContent = label;
    if (status.firstChild !== approvalJump) status.replaceChildren(approvalJump);
  } else status.textContent = !online ? offlineLabel : elsewhere ? "Working in another chat" : "";
}

function atBottom() {
  return transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop <= 96;
}

function syncLatest() {
  transcript.classList.toggle("scrolled", transcript.scrollTop > 0);
  const hidden = !!transcript.hidden || atBottom();
  if (hidden && document.activeElement === latest) prompt.focus({ preventScroll: true });
  latest.setAttribute("aria-hidden", String(hidden));
  latest.tabIndex = hidden ? -1 : 0;
}

transcript.onscroll = syncLatest;
const layout = new ResizeObserver(syncLatest);
layout.observe(transcript);
latest.onclick = () => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  transcript.scrollTo({ top: transcript.scrollHeight, behavior: reduce ? "instant" : "smooth" });
  prompt.focus({ preventScroll: true });
};

function select(chat?: Chat, project = chat?.project ?? null) {
  // An open search can still contain a row deleted during reconnect.
  if (chat && !allChats.includes(chat)) return;
  mcp.close();
  if (chat !== active || activeProject !== project) viewer.leaveProject();
  mentions.dismiss();
  dismissReferenceMenu();
  clipboard.clear();
  clearImageCopy();
  clearSelection();
  if (chat !== active) find.reset();
  if (active) {
    active.button.removeAttribute("aria-current");
    active.scroll = atBottom() ? null : transcript.scrollTop;
    layout.unobserve(active.body);
  }
  active = chat;
  if (chat) markUnread(chat.button, false);
  showQuotes();
  activeProject = project;
  rememberProject(project);
  if ((chat?.pinned || projects.isPinned(project)) && pinned.hidden) pinnedHeading.click();
  if (!chat?.pinned) {
    projects.find(project)?.reveal(chat?.button);
    if (chat && !project && chats.hidden) recents.click();
  }
  active?.button.setAttribute("aria-current", "page");
  prompt.setCustomValidity("");
  prompt.value = chat?.text ?? "";
  transcript.replaceChildren(...(chat ? [chat.body] : []));
  if (chat) layout.observe(chat.body);
  transcript.hidden = !chat?.body.childElementCount;
  messages.show(chat?.body);
  if (narrow.matches) setSidebar(false);
  if (!sidebar.hidden) chat?.button.scrollIntoView({ block: "nearest" });
  refresh();
  transcript.scrollTop = chat?.scroll ?? transcript.scrollHeight;
  syncLatest();
  remember();
  const approval = pending && pending.chat === chat ? pending.view.activity.approval : undefined;
  if (approval) {
    viewer.revealChat();
    approval.scrollIntoView({ block: "nearest" });
    approval.focus({ preventScroll: true });
  } else {
    prompt.focus();
  }
}

function labelDraft(chat: Chat) {
  chat.button.textContent = chat.title || chat.text.replace(/^[\s\u0085]+/u, "").split("\n")[0]?.trimEnd() || "New chat";
}

function renameChat(chat: Chat) {
  rename(chat.button.textContent, title => {
    chat.title = title;
    chat.button.textContent = title;
    refresh();
    remember();
  });
}

function detachProject(id: string) {
  if (activeProject === id) {
    mentions.dismiss();
    dismissReferenceMenu();
  }
  for (const chat of allChats) {
    if (chat.project === id) {
      chat.project = null;
      delete chat.instructions;
      disableReferences(chat.body);
    }
  }
  projects.remove(id, chats);
  if (activeProject === id) {
    activeProject = null;
    rememberProject(null);
  }
  if (chats.hidden) recents.click();
}

const removeProject = removalDialog(element("remove-project", HTMLDialogElement), id => {
  if (pending) return "Finish or stop the running request before removing a project.";
  if (!online || !transmit({ kind: "removeProject", id })) return "Reconnect and try again.";
  return null;
}, id => {
  detachProject(id);
  refresh();
  remember();
  prompt.focus();
});

const deleteDialog = element("delete-chat", HTMLDialogElement);
deleteDialog.onclose = refresh;
const deletion = removalDialog(deleteDialog, thread => {
  if (pending) return "Finish or stop the running request before deleting a chat.";
  if (!online || !transmit({ kind: "delete", thread })) return "Reconnect and try again.";
  return null;
}, (thread, foreground) => {
  const index = allChats.findIndex(chat => chat.id === thread);
  if (index < 0) return;
  const [removed] = allChats.splice(index, 1);
  if (!removed) return;
  removed.button.closest("li")?.remove();
  projects.find(removed.project)?.refresh();
  if (active === removed) select();
  else {
    refresh();
    remember();
    if (!foreground) return;
    if (!sidebar.hidden && active) active.button.focus({ preventScroll: true });
    else prompt.focus();
  }
});

function togglePin(chat: Chat) {
  const row = chat.button.closest("li");
  if (!row) return;
  const group = projects.find(chat.project);
  chat.pinned = !chat.pinned;
  row.hidden = false;
  if (chat.pinned) {
    pinnedChats.prepend(row);
    if (pinned.hidden) pinnedHeading.click();
    group?.refresh();
  } else {
    (group?.list ?? chats).prepend(row);
    if (projects.isPinned(chat.project) && pinned.hidden) pinnedHeading.click();
    group?.reveal();
    if (!group && chats.hidden) recents.click();
  }
  refresh();
  remember();
  if (document.activeElement === prompt) return;
  if (chat.button.checkVisibility()) chat.button.focus();
  else prompt.focus();
}

function chatActions(get: () => Chat | undefined): ChatActions {
  function readable() {
    const chat = get();
    return chat?.body.childElementCount && pending?.chat !== chat ? chat : undefined;
  }
  return {
    rename() {
      const chat = get();
      if (chat) renameChat(chat);
    },
    remove() {
      const chat = get();
      if (chat) deletion.open(chat.id, chat.button.textContent);
    },
    pinned: () => !!get()?.pinned,
    togglePin() {
      const chat = get();
      if (chat) togglePin(chat);
    },
    unread: () => readable()?.button.classList.contains("unread"),
    canCopy: () => readable() !== undefined,
    copyMarkdown() {
      const chat = readable();
      if (chat) void clipboard.markdown(conversationMarkdown(chat.button.textContent, chat.body));
    },
    toggleUnread() {
      const button = readable()?.button;
      if (button) markUnread(button, !button.classList.contains("unread"));
      preview.refresh();
    },
  };
}

const currentActions = chatActions(() => active);
current.after(chatMenu(current, currentActions));

function addChat(draft?: Draft): Chat {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "New chat";
  const chat: Chat = {
    queue: new FollowUps(),
    history: new PromptHistory(),
    quotes: [],
    button, project: activeProject, title: null, pinned: false,
    text: prompt.value, model: defaultModel, effort: null,
    ...draft,
    id: draft?.id ?? crypto.randomUUID(),
    body: document.createElement("div"), scroll: null,
  };
  allChats.push(chat);
  button.onclick = () => { select(chat); };
  const group = projects.find(chat.project);
  if (!group) chat.project = null;
  const list = chat.pinned ? pinnedChats : group?.list ?? chats;
  list.prepend(sidebarRow(button, chatActions(() => chat)));
  // Restore a folder in one pass. Only mount and observe the selected chat.
  if (draft) {
    labelDraft(chat);
    return chat;
  }
  group?.reveal();
  if (!group && chats.hidden) recents.click();
  button.setAttribute("aria-current", "page");
  transcript.replaceChildren(chat.body);
  layout.observe(chat.body);
  return chat;
}

prompt.oninput = () => {
  prompt.setCustomValidity("");
  if (pending && pending.chat === active && !active.queue.editing) delete pending.retryDraft;
  if (!active && hasMessage(prompt.value)) active = addChat();
  if (active) {
    active.history.reset();
    active.text = prompt.value;
    if (!active.body.childElementCount) {
      labelDraft(active);
    }
  }
  refresh();
  if (pending && pending.chat === active) rememberFollowUp();
  else remember();
};

attach.onclick = () => { fileInput.click(); };
fileInput.onchange = () => {
  const files = Array.from(fileInput.files ?? []);
  fileInput.value = "";
  addFiles(files);
};
fileTransfers(prompt, element("drop-target", HTMLElement), addFiles, attachPaste);

function attachPaste(text: string) {
  if (prompt.readOnly) return false;
  if (active?.selection && active.selection.kind !== "ready") return false;
  const files = active?.selection?.files ?? [];
  const paste = pastedText(files, text);
  if (!paste) return false;
  active ??= addChat();
  active.selection = { kind: "ready", files: [...files, paste] };
  refresh();
  return true;
}

function addFiles(files: File[]) {
  if (!files.length || attach.disabled) return;
  active ??= addChat();
  const chat = active;
  const reading: Selection = { kind: "reading", files: chat.selection?.files ?? [] };
  chat.selection = reading;
  refresh();
  prompt.focus();
  void read(reading.files, files).then(selection => {
    if (chat.selection !== reading) return;
    chat.selection = selection;
    if (chat === active) refresh();
  });
}

const quickModels = recentModels(element("recent-models", HTMLElement), prompt, effort.supports, useModel, () => {
  if (choose.disabled) return;
  const roles = Object.values(saved).filter((s): s is string => !!s);
  return {
    model: active?.model || defaultModel,
    level: active?.effort ?? null,
    alternatives: [...recent].reverse().concat(roles, catalog.selectors()),
  };
});

const mentions = fileMentions(
  prompt, element("file-mentions", HTMLElement), element("file-match", HTMLTemplateElement),
  () => activeProject ? filenames.inProject(activeProject) : undefined,
);

function useModel(selector: string, level?: string | null) {
  active ??= addChat();
  if (level !== undefined) active.effort = level;
  else if ((active.model || defaultModel) !== selector) active.effort = null;
  active.model = selector;
  recent.delete(selector);
  recent.add(selector);
  if (recent.size > 5) {
    const oldest = recent.values().next();
    if (!oldest.done) recent.delete(oldest.value);
  }
  picker.close();
  remember();
  refresh();
  prompt.focus();
}

function openPicker() {
  model.value = active?.model || defaultModel;
  catalog.prefer(model.value);
  choices.replaceChildren();
  const options = new Map<string, string[]>();
  for (const [role, selector] of Object.entries(saved)) {
    if (!selector) continue;
    const roles = options.get(selector) ?? [];
    roles.push(role);
    options.set(selector, roles);
  }
  for (const selector of [...recent].reverse()) {
    if (!options.has(selector)) options.set(selector, []);
  }
  for (const [selector, roles] of options) {
    const button = document.createElement("button");
    button.type = "button";
    const name = document.createElement("span");
    name.textContent = selector;
    const label = document.createElement("small");
    label.textContent = roles.join(", ") || "Recent";
    button.append(name, label);
    button.setAttribute("aria-pressed", String(selector === model.value));
    button.onclick = () => { useModel(selector); };
    choices.append(button);
  }
  picker.showModal();
  const choice = choices.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    ?? choices.querySelector("button");
  if (choice) choice.focus();
  else model.select();
}

choices.onkeydown = event => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const buttons = Array.from(choices.querySelectorAll("button"));
  const current = buttons.findIndex(button => button === document.activeElement);
  const delta = event.key === "ArrowDown" ? 1 : -1;
  buttons[(current + delta + buttons.length) % buttons.length]?.focus();
};

choose.onclick = openPicker;
element("cancel", HTMLButtonElement).onclick = () => { picker.close(); };
element("model-form", HTMLFormElement).onsubmit = event => {
  event.preventDefault();
  if (!model.value.trim()) return;
  useModel(model.value.trim());
};

function stopTurn() {
  if (!pending || pending.chat !== active || pending.stopping) return;
  pending.stopping = "requested";
  rememberStop(pending.key);
  transmit({ kind: "stop", key: pending.key });
  pending.view.activity.stop();
  refresh();
}

function submit() {
  if (send.disabled || !active) return;
  if (pending) {
    stopTurn();
    return;
  }
  if (!active.model && !defaultModel) {
    openPicker();
    return;
  }
  const message = draft(active);
  if (!message || !startTurn(active, message, { mcp: active.mcp ?? null, instructions: active.instructions ?? null })) return;
  delete active.mcp;
  delete active.instructions;
  clearDraft(active);
  remember();
  transcript.scrollTop = transcript.scrollHeight;
}

function composerContents(chat: Chat): Outgoing {
  return { prompt: chat.text, files: chat.selection?.files ?? [], quotes: chat.quotes };
}

function fitsPrompt(text: string) {
  return new TextEncoder().encode(text).length <= 65536;
}

// The queued edit and an automatic retry both temporarily occupy the composer.
// Only the user's own follow-up belongs to the running turn.
function rememberFollowUp() {
  if (!pending || !online) return;
  const { chat, key, rememberedFollowUp, retryDraft } = pending;
  // A retry temporarily fills an empty composer. Reassert that empty value
  // on reconnect in case the previous socket lost the user's clear.
  const value = retryDraft ? "" : chat.queue.editing?.draft.prompt ?? chat.text;
  const text = fitsPrompt(value) ? value : "";
  const rows = chat.queue.textRows();
  const previous = rememberedFollowUp?.queue;
  const changed = rows.length !== previous?.length
    || rows.some((row, i) => row.id !== previous[i]?.id || row.text !== previous[i].text);
  if (!changed && text === rememberedFollowUp?.text) return;
  // Enqueue and clear the draft together. Typing alone never resends the rows.
  if (transmit({ kind: "rememberFollowUp", key, text, queue: changed ? rows : null })) {
    pending.rememberedFollowUp = { text, queue: rows };
  }
}

function refreshFollowUps() {
  rememberFollowUp();
  refresh();
}

function draft(chat: Chat): Outgoing | undefined {
  if (!fitsPrompt(chat.text)) {
    prompt.setCustomValidity("Shorten your message to 64 KB or less.");
    prompt.reportValidity();
    return;
  }
  return composerContents(chat);
}

function clearDraft(chat: Chat) {
  if (pending?.chat === chat) delete pending.retryDraft;
  chat.history.reset();
  delete chat.selection;
  chat.quotes = [];
  showQuotes();
  prompt.value = chat.text = "";
  prompt.setCustomValidity("");
  refreshFollowUps();
  prompt.focus();
}

function canEditQueued() {
  return !!active && !prompt.readOnly && !active.queue.editing && (!active.selection || active.selection.kind === "ready");
}

function loadComposer(chat: Chat, message: Outgoing) {
  chat.history.reset();
  prompt.value = chat.text = message.prompt;
  chat.quotes = message.quotes;
  if (message.files.length) chat.selection = { kind: "ready", files: message.files };
  else delete chat.selection;
  prompt.setCustomValidity("");
  showQuotes();
  refreshFollowUps();
  prompt.focus();
}

function editQueued(message: QueuedMessage) {
  if (!active || !canEditQueued()) return;
  if (!active.queue.beginEdit(message, {
    ...composerContents(active),
    start: prompt.selectionStart, end: prompt.selectionEnd, direction: prompt.selectionDirection,
  })) return;
  loadComposer(active, message);
  prompt.setSelectionRange(message.prompt.length, message.prompt.length);
}

function finishQueuedEdit(chat: Chat, message?: Outgoing) {
  const saved = chat.queue.finishEdit(pending?.chat === chat, message);
  loadComposer(chat, saved);
  prompt.setSelectionRange(saved.start, saved.end, saved.direction);
}

function undoQueuedEdit() {
  const edit = active?.queue.editing;
  if (!active || !edit || edit.original.prompt !== prompt.value) return false;
  finishQueuedEdit(active);
  return true;
}

function queueDraft() {
  if (!active || queue.hidden || queue.disabled) return;
  const message = draft(active);
  if (!message) return;
  if (active.queue.editing) {
    finishQueuedEdit(active, message);
    return;
  }
  if (!active.queue.add(message)) {
    prompt.setCustomValidity("You can queue up to 8 messages.");
    prompt.reportValidity();
    return;
  }
  clearDraft(active);
}

// Keep the queued copy until the loop consumes this exact instruction.
// A successful socket write alone cannot tell us whether the turn ended.
function steerQueued(message: QueuedMessage) {
  if (!pending || !active || pending.chat !== active || pending.stopping || !online) return;
  const followUps = active.queue;
  if (followUps.steering || !followUps.messages.includes(message) || message.files.length || message.quotes.length) return;
  if (!transmit({ kind: "steer", key: pending.key, request: message.id, text: message.prompt })) {
    followUps.pause(false);
  } else {
    followUps.steering = message;
  }
  refresh();
}

function nextFollowUp(chat: Chat, resume = false) {
  if (!chat.queue.messages.length) return;
  chat.queue.advance(message => startTurn(chat, message), resume);
  refreshFollowUps();
}

// A queued turn can start in another chat. Appending it must not clear
// the live composer, switch threads, or move the user's reading position.
function startTurn(
  chat: Chat, message: Outgoing,
  context: { mcp: string | null; instructions: Instructions | null } = { mcp: null, instructions: null },
): boolean {
  const model = chat.model || defaultModel;
  if (pending || !online || !model || deletion.pending(chat.id) || effort.problem(model, chat.effort)) return false;
  const id = crypto.randomUUID();
  const { prompt: text, files, quotes } = message;
  const input: TurnInput = {
    thread: chat.id, project: chat.project, id, model, effort: chat.effort,
    ...context, prompt: text, quotes, files: files.map(file => file.payload),
  };
  if (!transmit({ kind: "ask", ...input })) return false;
  rememberTurn(input);
  displayTurn(chat, message, input);
  return true;
}

// Sharing the rendering path must never imply sharing the send action.
function displayTurn(chat: Chat, message: Outgoing, input: TurnInput, recovery?: RestoredTurn) {
  const { thread, id, model, instructions } = input;
  const started = performance.now() - (recovery?.elapsedMs ?? 0);
  if (chat === active) markUnread(chat.button, false);
  chat.history.record(message.prompt);
  chat.model = model;
  const view = turn(message, { model, inProject: chat.project !== null, instructions, started });
  pending = {
    ...message, key: { thread, id }, chat, model, usage: chat.usage, effort: chat.effort, view, seen: 0,
    rememberedFollowUp: { text: recovery?.followUp ?? "", queue: recovery?.queue ?? [] },
  };
  if (recovery && interruptedStop(pending.key)) pending.stopping = "restored";
  chat.body.append(view.row);
  if (chat === active) {
    transcript.hidden = false;
    messages.append(view.row);
  }
}

function rebuildTurn(recovery: RestoredTurn): Chat {
  const { input, followUp, queue, steering } = recovery;
  const { thread, prompt, quotes, model, effort, project } = input;
  const chat = addChat({ id: thread, text: prompt, model, effort, project, pinned: false, title: null });
  chat.text = followUp;
  chat.queue.restore(queue, steering);
  displayTurn(chat, { prompt, quotes, files: input.files.map(restoredFile) }, input, recovery);
  return chat;
}

function releaseTurn() {
  if (!pending) return;
  const followUps = pending.chat.queue;
  if (followUps.steering) {
    followUps.steering = undefined;
    if (!followUps.paused) followUps.pause(false);
  }
  markApproval(pending.chat, null);
  pending.chat.button.classList.remove("running");
  pending = undefined;
  rememberTurn(null);
  refresh();
}

function restorePrompt(turn: Pending) {
  const { chat } = turn;
  // A pending server or instruction file belongs to the next manual send.
  // Never combine it with retry text from a different, queued turn.
  if (chat.queue.editing || chat.text || chat.selection || chat.quotes.length || chat.mcp || chat.instructions) return false;
  chat.text = turn.prompt;
  chat.quotes = turn.quotes;
  if (turn.files.length) chat.selection = { kind: "ready", files: turn.files };
  if (chat === active) {
    prompt.value = chat.text;
    showQuotes();
  }
  return true;
}

function interrupt(label: string, restore = true) {
  if (!pending) return;
  const { view, chat } = pending;
  chat.queue.pause(pending.stopping !== undefined || label === "Stopped");
  view.activity.end(label);
  view.finish(label);
  if (restore) restorePrompt(pending);
  releaseTurn();
}

function showReply(turn: Pending, event: Reply) {
  const { chat, view } = turn;
  quickModels.used(turn.model, turn.effort);
  chat.usage = reportedUsage(turn.model, event);
  renderMarkdown(view.answer, event.text);
  view.finish(event.text);
  view.row.append(answerActions(event.text));
  view.activity.end(
    "Worked for " + duration(event.elapsedMs) + (event.partial ? " · Incomplete" : ""),
    event.partial ? "This reply ended early. It’s included in follow-ups, so you can ask the model to continue." : undefined,
  );
  if (chat !== active) markUnread(chat.button, true);
}

function retractRetryDraft(turn: Pending) {
  if (!turn.retryDraft) return;
  const { chat } = turn;
  // Editing a queued message temporarily stores the composer behind it.
  // If the user changed only files or quotes, keep the retry marked so
  // a later queue change cannot save its text as a follow-up.
  const { editing } = chat.queue;
  if (!editing && chat.selection && chat.selection.kind !== "ready") return;
  const current = editing?.draft ?? composerContents(chat);
  if (current.prompt !== turn.prompt || current.quotes !== turn.quotes) return;
  if (turn.files.length ? current.files !== turn.files : current.files.length > 0) return;
  delete turn.retryDraft;
  if (editing) {
    editing.draft = { prompt: "", files: [], quotes: [], start: 0, end: 0, direction: "none" };
    return;
  }
  chat.text = "";
  chat.quotes = [];
  delete chat.selection;
  if (chat === active) {
    prompt.value = "";
    showQuotes();
  }
}

// A late answer or Stopped may already be in the replay. Only a turn
// still pending after its final replay item needs cancellation again.
function retryStop() {
  if (!pending?.replay || pending.seen !== pending.replay.through) return;
  if (pending.stopping !== "replay" && pending.stopping !== "restored") return;
  // A retry recovered from storage must be spent before it is sent.
  // Same-window retries are already bounded by the in-memory state.
  if (!rememberStop(null) && pending.stopping === "restored") {
    delete pending.stopping;
    pending.view.activity.resume(pending.replay.approval, true);
    refresh();
    return;
  }
  pending.stopping = "retried";
  transmit({ kind: "stop", key: pending.key });
}

function resumeTurn(resume: Resume | null) {
  if (!pending) return;
  if (!resume || pending.key.id !== resume.id) {
    // The prompt was already offered at disconnect and may have been cleared.
    interrupt("Connection lost. The request may have completed.", false);
    return;
  }
  const { chat, view } = pending;
  const follow = chat === active && atBottom() && !find.hasMatch();
  // Release a dropped request. Only a full reload supplies a steering
  // marker checked by the server against the queued text.
  if (chat.queue.steering?.id !== resume.steering) chat.queue.steering = undefined;
  rememberFollowUp();
  retractRetryDraft(pending);
  // The server streams any missed items and a fresh preview. Keep the
  // completed activity nodes and their disclosure state intact.
  view.answer.replaceChildren();
  pending.replay = resume;
  if (pending.stopping && pending.stopping !== "retried") {
    if (pending.stopping === "requested") pending.stopping = "replay";
    view.activity.stop();
    retryStop();
  } else {
    // If the retry was also lost, leave Stop available to the user.
    delete pending.stopping;
    view.activity.resume(resume.approval, pending.seen === resume.through);
  }
  if (follow) transcript.scrollTop = transcript.scrollHeight;
}

function receive(event: Event) {
  if (event.kind === "mcpServers") {
    mcp.receive(event.id, event.servers);
    return;
  }
  if (event.kind === "folder" || event.kind === "filePreview") {
    filesPanel.receive(event);
    return;
  }
  if (event.kind === "fileMatches") {
    filenames.receive(event.id, event.paths);
    return;
  }
  if (event.kind === "levels") {
    effort.receive(event.model, event.levels);
    refresh();
    return;
  }
  if (event.kind === "catalog") {
    catalog.receive(event.id, event.models);
    if (event.models) {
      effort.reload();
      refresh();
    }
    return;
  }
  if (event.kind === "deletion") {
    deletion.complete(event.thread, event.removed);
    return;
  }
  if (event.kind === "projectRemoved") {
    removeProject.complete(event.id, event.removed);
    return;
  }
  if (event.kind === "projectRenamed") {
    projectWarning.hidden = !!event.project;
    projectWarning.textContent = event.project ? "" : "Failed to rename project. Choose a unique, readable name.";
    if (event.project) projects.add(event.project);
    refresh();
    return;
  }
  if (event.kind === "projectPicked") {
    picking = false;
    projectWarning.hidden = !event.failed;
    projectWarning.textContent = event.failed ? "Couldn’t add project. Choose another folder." : "";
    if (event.project) {
      projects.add(event.project);
      select(undefined, event.project.id);
    } else refresh();
    return;
  }
  if (event.kind === "storage") {
    unsaved = event.unsaved;
    draftWarning();
    return;
  }
  if (event.kind === "ready") {
    online = true;
    retry.hidden = true;
    catalog.configure(event.providers);
    unsaved = event.unsaved;
    saved = event.models;
    defaultModel = saved.default ?? "";
    event.projects.forEach(projects.add);
    for (const id of projects.ids()) {
      if (!event.projects.some(project => project.id === id)) detachProject(id);
    }
    const reloaded = event.restore ? rebuildTurn(event.restore) : undefined;
    if (!event.resume) rememberTurn(null);
    resumeTurn(event.resume);
    deletion.reconnect();
    restore(event.drafts, reloaded);
    refresh();
    return;
  }
  if (!pending || event.id !== pending.key.id) return;
  if (event.kind === "steerRejected") {
    // Rejections are socket responses, never part of the replay cursor.
    if (event.request === pending.chat.queue.steering?.id) {
      pending.chat.queue.steering = undefined;
      pending.chat.queue.paused = "Queue paused. " + event.message;
      refresh();
    }
    return;
  }
  if (event.kind !== "preview") pending.seen++;
  if (pending.replay && pending.seen > pending.replay.through) delete pending.replay;
  const follow = pending.chat === active && atBottom() && !find.hasMatch();
  const { view, key } = pending;
  switch (event.kind) {
    case "mcp":
    case "passages":
    case "grep":
    case "glob":
    case "listDir":
    case "read":
    case "review":
      view.activity.review(event, ("automatic" in event && event.automatic)
        || (pending.replay && pending.replay.approval !== event.step) ? undefined : decision => {
        if (!pending || pending.key !== key || pending.chat !== active || pending.stopping || !online) return false;
        const ok = transmit({ kind: "decide", key: pending.key, step: event.step, decision });
        if (ok) {
          refresh();
          prompt.focus();
        }
        return ok;
      });
      if (pending.stopping) view.activity.stop();
      refresh();
      break;
    case "steered": {
      const { chat } = pending;
      chat.queue.consume(event.request, event.text);
      // A failed turn leaves no model history. Keep accepted corrections in
      // its retry copy, separate from the transcript and any newer draft.
      pending.prompt += "\n\n" + event.text;
      chat.history.record(event.text);
      view.steer(event.text);
      refreshFollowUps();
      break;
    }
    case "toolStarted":
      view.activity.started(event.step, !pending.replay || pending.seen === pending.replay.through);
      if (pending.stopping) view.activity.stop();
      refresh();
      break;
    case "output":
      view.activity.output(event);
      refresh();
      break;
    case "blocked":
      view.activity.blocked(event.reason);
      break;
    case "update":
      view.answer.replaceChildren();
      view.activity.update(event.text);
      pending.usage = reportedUsage(pending.model, event);
      if (pending.chat === active) showContext(pending.usage);
      break;
    case "preview":
      view.answer.append(event.text);
      break;
    case "answer": {
      const { chat, stopping } = pending;
      showReply(pending, event);
      if (stopping || event.partial) chat.queue.pause(stopping !== undefined);
      releaseTurn();
      nextFollowUp(chat);
      break;
    }
    case "stopped":
      interrupt("Stopped");
      break;
    case "failed":
      interrupt(event.message);
      break;
  }
  retryStop();
  if (follow) transcript.scrollTop = transcript.scrollHeight;
}

function disconnected(state: Offline) {
  offlineLabel = state === "disconnected" ? "Disconnected" : "Reconnecting…";
  retry.hidden = state === "connecting";
  if (online) {
    online = false;
    filesPanel.cancel();
    mcp.close();
    mentions.dismiss();
    filenames.interrupt();
    effort.clear();
    picking = false;
    catalog.configure(null);
    deletion.disconnected();
    removeProject.disconnected();
    if (pending) {
      // Reassert both the composer and the queue if the last write was lost.
      delete pending.rememberedFollowUp;
      pending.chat.queue.pause(pending.stopping !== undefined);
      pending.view.activity.suspend();
      pending.retryDraft ||= restorePrompt(pending);
    }
  }
  refresh();
}

const { transmit, reconnect } = connect(receive, disconnected, () => {
  if (pending) return { recover: pending.key, seen: pending.seen, restore: false };
  const recover = restored ? null : interruptedTurn();
  return { recover, seen: 0, restore: recover !== null };
});
retry.onclick = () => {
  reconnect();
  prompt.focus();
};
function recall(event: KeyboardEvent) {
  if (!active || active.queue.editing || event.defaultPrevented || event.isComposing
    || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
    || prompt.selectionStart !== prompt.value.length) return;
  const older = event.key === "ArrowUp";
  if (!older && event.key !== "ArrowDown") return;
  const last = active.queue.messages.at(-1);
  if (older && !prompt.value && last) {
    if (canEditQueued()) {
      event.preventDefault();
      editQueued(last);
    }
    return;
  }
  const text = active.history.step(prompt.value, older);
  if (text === undefined) return;
  event.preventDefault();
  prompt.value = active.text = text;
  prompt.setSelectionRange(text.length, text.length);
  prompt.setCustomValidity("");
  refreshFollowUps();
}

send.onclick = submit;
queue.onclick = queueDraft;
prompt.onkeydown = event => {
  if (prompt.readOnly) return;
  recall(event);
  if (!event.defaultPrevented && !event.isComposing && event.ctrlKey && !event.altKey && !event.shiftKey
    && event.code === "KeyZ" && undoQueuedEdit()) {
    event.preventDefault();
    return;
  }
  if (!event.defaultPrevented && !event.isComposing && !event.shiftKey && event.key === "Enter") {
    event.preventDefault();
    if (event.repeat) return;
    if (active?.queue.editing) queueDraft();
    else if (!pending) submit();
    else if (event.ctrlKey && !event.altKey && !event.metaKey) queueDraft();
  }
};

create.onclick = () => { select(); };
const switcher = element("switcher", HTMLDialogElement);
const search = chatSearch(
  switcher,
  element("query", HTMLInputElement),
  element("results", HTMLElement),
  element("no-results", HTMLElement),
  () => allChats.slice().reverse().map(chat => ({
    title: chat.button.textContent || "New chat",
    detail: chat.text,
    choose: () => { select(chat); },
  })),
);
searchButton.onclick = search;
desktopMenus(
  element("menus", HTMLElement), prompt,
  element("keyboard", HTMLDialogElement), element("edit-notice", HTMLElement),
    {
      openFolder, create: () => { select(); }, search, sidebar: () => { setSidebar(!!sidebar.hidden); },
      toggleTheme: appearance.toggleTheme,
      find: openFind,
      chatId: () => active?.id,
      attachPaste, undoQueuedEdit,
    },
);
element("close-search", HTMLButtonElement).onclick = () => { switcher.close(); };

function moveInSidebar(previous: boolean) {
  // The sidebar presents the newest chat first.
  const index = active ? allChats.indexOf(active) : allChats.length;
  const neighbor = allChats[index + (previous ? 1 : -1)];
  if (!neighbor) return;
  select(neighbor);
}

// Observe Escape before a nested control can dismiss itself or move focus.
// A second press immediately after dismissal should not cancel the turn.
let ignoreStopUntil = 0;
window.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !pending) return;
  const nested = event.target instanceof Element && event.target.closest("#file-viewer, #message-nav, select, .moving");
  if (event.repeat || event.timeStamp < ignoreStopUntil || nested || find.isOpen() || (narrow.matches && !sidebar.hidden)
    || document.querySelector("dialog[open], :popover-open, #drop-target:not([hidden]), #context:not(.dismissed):is(:hover, :focus-within)")) {
    ignoreStopUntil = event.timeStamp + 500;
  }
}, true);

document.addEventListener("keydown", event => {
  if (document.querySelector("dialog[open], :popover-open") || event.isComposing) return;
  const primary = event.ctrlKey || event.metaKey;
  if (event.altKey && !primary && !event.shiftKey && event.code === "KeyM") {
    event.preventDefault();
    if (!event.repeat) quickModels.open();
    return;
  }
  if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.code === "KeyM") {
    event.preventDefault();
    if (!event.repeat && !choose.disabled) openPicker();
    return;
  }
  if (primary && event.shiftKey && !event.altKey && event.code === "Semicolon") {
    event.preventDefault();
    if (!event.repeat) void clipboard.lastCode();
    return;
  }
  if (primary && event.shiftKey && !event.altKey && event.code === "KeyT") {
    event.preventDefault();
    if (!event.repeat) viewer.reopen();
    return;
  }
  if (primary && event.shiftKey && !event.altKey && event.code === "KeyU") {
    event.preventDefault();
    if (!event.repeat && currentActions.unread() === false) currentActions.toggleUnread();
    return;
  }
  if (event.altKey && !primary && !event.shiftKey && !event.defaultPrevented
    && (event.key === "ArrowUp" || event.key === "ArrowDown")
    && !(event.target instanceof HTMLSelectElement) && !find.isOpen()) {
    if (messages.move(event.key === "ArrowDown")) event.preventDefault();
    return;
  }
  if (primary && !event.shiftKey && !event.altKey && event.code === "KeyF") {
    event.preventDefault();
    openFind();
    return;
  }
  if (event.key === "Escape" && find.isOpen()) {
    event.preventDefault();
    find.close();
    return;
  }
  if (primary && event.shiftKey && !event.altKey && event.code === "Delete" && active) {
    event.preventDefault();
    if (!event.repeat) deletion.open(active.id, active.button.textContent);
    return;
  }
  if (primary && !event.altKey && !event.shiftKey && event.code === "KeyO") {
    event.preventDefault();
    if (!event.repeat) openFolder();
    return;
  }
  if (primary && !event.altKey && !event.shiftKey && event.code === "KeyK") {
    event.preventDefault();
    search();
    return;
  }
  if (primary && event.altKey && !event.shiftKey) {
    if (event.code === "KeyB" && !event.getModifierState("AltGraph")) {
      if (!event.repeat && viewer.toggle()) event.preventDefault();
      return;
    }
    const previous = event.code === "BracketLeft" || event.code === "ArrowLeft";
    const next = event.code === "BracketRight" || event.code === "ArrowRight";
    if (event.code === "KeyP" && active && !event.getModifierState("AltGraph")) {
      event.preventDefault();
      if (!event.repeat) currentActions.togglePin();
    } else if (event.code === "KeyR" && active) {
      event.preventDefault();
      if (!event.repeat) renameChat(active);
    } else if (previous || next) {
      event.preventDefault();
      moveInSidebar(previous);
    } else if (event.code === "KeyA" && pending?.view.activity.approval) {
      event.preventDefault();
      select(pending.chat);
    }
    return;
  }
  if (primary && !event.altKey && event.code === (event.shiftKey ? "KeyS" : "KeyB")) {
    event.preventDefault();
    if (!event.repeat) setSidebar(sidebar.hidden === true);
    return;
  }
  if (primary && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "n") {
    event.preventDefault();
    select();
  }
  if (event.key === "Escape" && narrow.matches && !sidebar.hidden) {
    setSidebar(false);
    prompt.focus();
    return;
  }
  if (event.key === "Escape" && !primary && !event.shiftKey && !event.altKey && !event.defaultPrevented
    && event.timeStamp >= ignoreStopUntil && document.hasFocus() && canStopFromEscape()) {
    event.preventDefault();
    stopTurn();
  }
});

prompt.focus();
refresh();
