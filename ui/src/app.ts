// Scope: Top-level client composition wiring workspace state, host transport, and area coordinators.
// Excludes: Feature DOM construction, parsing, modal keyboard loops, and native Tauri calls (delegated to shell/, transport/, turns/, composer/, chats/, files/, models/, transcript/).

import { chatList } from "./chats/chat-list";
import { activityOverview } from "./chats/activity-overview";
import { approvalMode } from "./turns/approval-mode";
import { approvalNavigator } from "./turns/approval-navigation";
import { toastStack } from "./shell/toasts";
import { startupSurface } from "./shell/startup";
import { sidebarResize } from "./shell/sidebar-resize";
import { settings } from "./shell/settings";
import { chatHistory } from "./chats/chat-history";
import type { Chat, Workspace } from "./chats/chat";
import { chatClipboard } from "./shell/clipboard";
import { composer } from "./composer/composer";
import { composerActions, type ComposerActions, type ComposerBlock } from "./composer/composer-actions";
import { composerFiles } from "./composer/composer-files";
import { connect, type Offline } from "./transport/connection";
import { connectionStatus } from "./transport/connection-status";
import { draftStorage } from "./chats/draft-storage";
import { element } from "./shell/element";
import { findInView } from "./transcript/find";
import { conversationRecovery } from "./composer/conversation-recovery";
import { latestMessage } from "./transcript/latest-message";
import { codeReadingLayout } from "./transcript/code-reading";
import { webLinks } from "./shell/web-links";
import { messageNavigation } from "./transcript/message-navigation";
import { draftActions } from "./chats/duplicate-draft";
import { modelControls } from "./models/model-controls";
import { MAX_RECOVERED_CHATS, type Command, type Event } from "./protocol";
import { referenceMenu } from "./files/reference-menu";
import { chatNavigation } from "./chats/chat-navigation";
import { desktopShortcuts } from "./shell/shortcuts";
import { readStateView } from "./chats/read-state-view";
import { initializeTitlebar } from "./shell/titlebar";
import { textSaveNotice } from "./shell/save-text";
import { textSaveActions } from "./shell/text-save-actions";
import { windowFullscreen } from "./shell/window-fullscreen";
import { windowZoom } from "./shell/window-zoom";
import { turnController } from "./turns/turn-controller";
import { rememberChat, rememberProject } from "./turns/turn-recovery";

const startup = startupSurface(document.body, element("startup", HTMLElement));
const toasts = toastStack(document);
sidebarResize(element("sidebar", HTMLElement), element("sidebar-resize", HTMLElement), element("toggle", HTMLElement));
const workspace: Workspace = { active: undefined, project: null, chats: [], online: false };
const prompt = element("prompt", HTMLTextAreaElement);
const retry = element("retry", HTMLButtonElement);
const status = element("connection", HTMLElement);
const fullscreen = windowFullscreen(toasts);
const zoom = windowZoom(toasts);
let offlineLabel = "Connecting…";

initializeTitlebar(element("window-controls", HTMLElement));
const transcript = element("transcript", HTMLElement);
const clipboard = chatClipboard(transcript, toasts);
const saveNotice = textSaveNotice(toasts);
const codeSaves = textSaveActions(transcript, toasts);
const syncCodeReading = codeReadingLayout(transcript);
const dismissWebLinks = webLinks(transcript, clipboard.url, toasts);
const dismissReferenceMenu = referenceMenu(transcript, clipboard.path);
const messages = messageNavigation(transcript, element("message-nav", HTMLElement), {
  current: () => workspace.active,
  reveal() {
    editor.collapseEditor();
    files.viewer.revealChat();
  },
});
const find = findInView(element("find", HTMLElement), transcript, prompt);
const layout = latestMessage(transcript, prompt, element("latest", HTMLButtonElement));

function transmit(command: Command): boolean {
  return connection.transmit(command);
}

function remember(): void {
  drafts.remember();
}

const readStates = readStateView(workspace, transcript, {
  transmit,
  refresh,
  caughtUp: () => workspace.online,
  historyError: () => history.error,
  overlay: () => list.shortcuts.overlayOpen(),
  retry,
  prompt,
  reconnect: () => {
    connection.reconnect();
  },
});
const navigation = chatNavigation(workspace,
  chat => !list.deleting(chat.id) && !list.archives.archived(chat.id) && !list.archives.block(chat.id),
  chat => { select(chat); },
  () => document.body.hasAttribute("data-starting") || !!document.querySelector("dialog[open], :popover-open")
    || list.shortcuts.overlayOpen(),
);
const select: typeof renderSelection = (chat, project, view) => {
  navigation.record();
  readStates.select(chat?.id ?? null, "open", () => {
    renderSelection(chat, project, view);
    navigation.record();
  });
};
const restoreSelection: typeof select = (chat, project, view) => {
  readStates.select(chat?.id ?? null, "restore", () => {
    renderSelection(chat, project, view);
  });
};
const list = chatList(workspace, {
  toasts,
  select,
  refresh,
  remember,
  transmit,
  readStates,
  pending: thread => controller.all.some(turn => turn.chat.id === thread),
  copyMarkdown: clipboard.markdown,
  save: saveNotice,
  storageStatus: () => drafts.status(),
  dismissReferences() {
    files.dismissMentions();
    dismissReferenceMenu();
  },
});
const canRestoreText = (chat: Chat) =>
  !list.deleting(chat.id) && !list.archives.archived(chat.id) && !list.archives.block(chat.id);
const recovery = conversationRecovery(workspace, {
  pending: id => controller.all.some(turn => turn.chat.id === id),
  writable: canRestoreText,
  settled: id =>
    history.complete && !history.error && !controller.recovering && !controller.all.some(turn => turn.chat.id === id),
  restoreText: (chat, text, focus) => editor.restorePlainText(chat, text, focus),
  restoreDrafts: (value, unsaved) => {
    drafts.restore(value, unsaved);
  },
  changed() {
    remember();
    refresh();
  },
});
const drafts = draftStorage(workspace, list, transmit, restoreSelection, recovery.idle, recovery.queued);
const preferences = settings(list.preferences, drafts);
const history = chatHistory(
  workspace,
  list.add,
  restoreSelection,
  key => {
    recovery.observed(key);
    readStates.rendered(key, "history");
  },
  recovery.queued.observedSteered,
);
const models = modelControls(workspace, prompt, {
  actions,
  ensureChat,
  transmit,
  refresh,
  remember,
});
const files = composerFiles(workspace, prompt, transcript, find, {
  actions,
  ensureChat,
  transmit,
  refresh,
  visibilityChanged() {
    readStates.sync();
    codeSaves.sync();
    syncCodeReading();
  },
});
const controller = turnController(workspace, {
  composerBlock,
  transmit,
  refresh,
  transcript,
  messages,
  prompt,
  idle: recovery.idle,
  queued: recovery.queued,
  rendered: readStates.rendered,
  addChat: draft => workspace.chats.find(chat => chat.id === draft.id) ?? list.add(draft),
  shouldFollow: () => layout.pinnedToBottom() && !find.hasMatch(),
  restorePrompt: turn => editor.restorePrompt(turn),
  retractRetryDraft: turn => {
    editor.retractRetryDraft(turn);
  },
  showContext: models.showContext,
  usedModel: models.used,
  modelFor(chat) {
    const model = chat.model || models.defaultModel;
    if (!model || list.deleting(chat.id) || list.archives.block(chat.id) || models.problem(chat)) return;
    return model;
  },
});
const editor = composer(workspace, prompt, controller, {
  actions,
  ensureChat,
  remember,
  refresh,
  chooseModel: models.open,
  canRestoreText,
  queued: {
    ...recovery.queued,
    prepareNew: recovery.idle.prepareNew,
    newMessageProblem: recovery.idle.newMessageProblem,
  },
  beforeExpand() {
    codeSaves.clear();
    if (!find.inFile()) find.close();
  },
  clearAttachmentUndo: files.clearAttachmentUndo,
  sendKey: list.preferences.sendKey,
  scrollToEnd() {
    transcript.scrollTop = transcript.scrollHeight;
  },
});
const activity = activityOverview(
  () => ({
    chats: workspace.chats,
    live: controller.all,
    online: workspace.online,
    taskbarAttention: list.preferences.taskbarAttention(),
  }),
  select,
  readStates,
);
const approvals = approvalMode(element("approval-mode", HTMLElement), {
  online: () => workspace.online,
  running: () => controller.all.length > 0,
  transmit,
});
const connectionLabel = connectionStatus(
  status,
  () => ({
    online: workspace.online,
    active: workspace.active,
    live: controller.all,
    offlineLabel: history.error ?? offlineLabel,
  }),
  select,
);

function composerBlock(): ComposerBlock | undefined {
  const { active } = workspace;
  return active
    ? list.deleting(active.id)
      ? { kind: "deletion" }
      : list.archives.block(active.id)
    : undefined;
}

function actions(): ComposerActions {
  const { active } = workspace;
  return composerActions(
    workspace,
    controller.current,
    composerBlock(),
    models.defaultModel,
    controller.all.length >= MAX_RECOVERED_CHATS
      ? "64 chats are running. Finish or stop one before sending another request."
      : active
        ? models.problem(active)
        : "",
  );
}

function refresh(): void {
  recovery.sync();
  const { active } = workspace;
  const pending = controller.current;
  // Start the model lookup before reporting whether the saved effort is valid.
  models.show(pending && pending.chat === active ? pending.usage : active?.usage);
  const available = actions();
  list.sync(
    drafts.writable,
    controller.all.map(turn => ({
      chat: turn.chat,
      approval: turn.view.activity.approval?.ariaLabel ?? null,
    })),
    history.error,
  );
  editor.sync(available);
  files.sync(available);
  readStates.sync();
  codeSaves.sync();
  syncCodeReading();
  activity.sync();
  preferences.refresh();
  approvals.sync();
  connectionLabel.sync();
  if (workspace.online) startup.reveal(controller.current?.view.activity.approval ?? prompt);
}

function ensureChat(): Chat {
  if (workspace.active) return workspace.active;
  const chat = list.create(prompt.value, models.defaultModel);
  transcript.replaceChildren(chat.body);
  layout.observe(chat.body);
  workspace.active = chat;
  navigation.record();
  rememberChat(chat.id);
  return chat;
}

function renderSelection(chat?: Chat, project = chat?.project ?? null, view: "chat" | "preserve" = "chat"): void {
  // An open search can still contain a row deleted during reconnect.
  if (chat && !workspace.chats.includes(chat)) return;
  editor.collapseEditor();
  const { active } = workspace;
  models.leave();
  files.leave(chat !== active || workspace.project !== project);
  dismissReferenceMenu();
  dismissWebLinks();
  clipboard.clear();
  saveNotice.clear();
  codeSaves.clear();
  if (chat !== active) find.reset();
  if (active) {
    active.button.removeAttribute("aria-current");
    active.scroll = layout.pinnedToBottom() ? null : transcript.scrollTop;
    layout.unobserve(active.body);
  }
  workspace.active = chat;
  workspace.project = project;
  rememberProject(project);
  rememberChat(chat?.id ?? null);
  prompt.setCustomValidity("");
  editor.switchDraft(active, chat);
  transcript.replaceChildren(...(chat ? [chat.body] : []));
  if (chat) layout.observe(chat.body);
  transcript.hidden = !chat?.hasTurns;
  messages.show(chat?.body);
  list.reveal();
  refresh();
  transcript.scrollTop = chat?.scroll ?? transcript.scrollHeight;
  layout.sync();
  remember();
  const pending = controller.current;
  const approval = pending && pending.chat === chat ? pending.view.activity.approval : undefined;
  if (view === "chat" || approval) files.viewer.revealChat();
  if (approval) {
    approval.scrollIntoView({ block: "nearest" });
    approval.focus({ preventScroll: true });
  } else if (view === "chat" || element("file-viewer", HTMLElement).hidden) {
    prompt.focus();
  }
}

function receive(event: Event) {
  if (event.kind === "ready") {
    controller.ready(event.active);
    workspace.online = history.complete && !controller.recovering;
    readStates.ready(event.readStates);
    approvals.ready(event.approvalsDisabled);
    retry.hidden = true;
    models.configure(event);
    list.reconcile(event.projects);
    list.archives.ready(event.archivedThreads, event.active);
    list.reconnect();
    recovery.ready(event);
    if (workspace.online) list.archives.caughtUp();
    refresh();
    return;
  }
  if (event.kind === "history") {
    history.append(event.turn);
    return;
  }
  if (event.kind === "historyError") {
    history.fail(`${event.message} Choose Reconnect to retry.`);
    retry.hidden = false;
    startup.reveal(retry);
    refresh();
    return;
  }
  if (event.kind === "readStates" || event.kind === "readStateResult") {
    readStates.receive(event);
    return;
  }
  if (event.kind === "historyComplete") {
    history.finish();
    transcript.hidden = !workspace.active?.hasTurns;
    messages.show(workspace.active?.body);
    workspace.online = !controller.recovering;
    if (workspace.online) list.archives.caughtUp();
    refresh();
    return;
  }
  if (event.kind === "resumed") {
    const restored = controller.resumed(event);
    if (restored) drafts.recovered(restored);
    workspace.online = history.complete && !controller.recovering;
    if (workspace.online) {
      list.archives.caughtUp();
      controller.refreshFollowUps();
      remember();
    } else {
      refresh();
    }
    return;
  }
  if (event.kind === "approvalMode" || event.kind === "enableApprovalsResult") {
    approvals.receive(event);
    return;
  }
  if (event.kind === "archiveResult") {
    list.archives.receive(event);
    return;
  }
  if (
    event.kind === "folder"
    || event.kind === "filePreview"
    || event.kind === "fileMatches"
  ) {
    files.receive(event);
    return;
  }
  if (
    event.kind === "levels"
    || event.kind === "catalog"
    || event.kind === "mcpServers"
    || event.kind === "pluginDetails"
  ) {
    models.receive(event);
    return;
  }
  if (
    event.kind === "deletion"
    || event.kind === "projectRemoved"
    || event.kind === "projectRenamed"
    || event.kind === "projectPicked"
  ) {
    if (event.kind === "deletion" && event.removed) recovery.forget(event.thread);
    list.receive(event);
    return;
  }
  if (event.kind === "storage") {
    drafts.report(event.unsaved);
    list.archives.sync();
    preferences.refresh();
    return;
  }
  controller.receive(event);
}

function disconnected(state: Offline) {
  readStates.disconnected();
  offlineLabel = state === "disconnected" ? "Disconnected" : "Reconnecting…";
  retry.hidden = state === "connecting";
  if (state !== "connecting") startup.reveal(retry);
  if (workspace.online) {
    workspace.online = false;
    files.disconnected();
    models.disconnect();
    list.disconnected();
    controller.disconnected();
  }
  approvals.disconnected();
  refresh();
}

const connection = connect(receive, disconnected, () => ({
  ...controller.recovery(drafts.restored),
  history: !history.complete,
}));
desktopShortcuts(workspace, list.shortcuts, {
  toasts,
  navigation,
  duplicateDraft: draftActions(workspace, transcript, prompt, {
    list,
    select,
    defaultModel: () => models.defaultModel,
    available: chat =>
      history.complete
      && !history.error
      && !controller.recovering
      && canRestoreText(chat)
      && !controller.all.some(turn => turn.chat.id === chat.id),
  }),
  select,
  approvals: approvalNavigator(workspace, () => controller.all, select),
  find: {
    ...find,
    open(file) {
      if (!file) editor.collapseEditor();
      find.open(file);
    },
  },
  viewer: files.viewer,
  activity,
  settings: preferences.open,
  zoom,
  fullscreen,
  messages: {
    ...messages,
    move(next) {
      editor.collapseEditor();
      return messages.move(next);
    },
  },
  copyLastCode: clipboard.lastCode,
  copyLastAnswer: clipboard.lastAnswer,
  models: { recent: models.openRecent, choose: models.open },
  editor: { attachPaste: files.attachPaste, undoQueuedEdit: editor.undoQueuedEdit },
  turn() {
    return {
      stop: actions().escapeStops ? controller.stopTurn : undefined,
    };
  },
});

prompt.focus();
refresh();
