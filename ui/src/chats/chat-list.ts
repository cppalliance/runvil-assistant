// Scope: Sidebar chat list coordinator wiring chat lifecycle, presentation settings, pin state, deletion, archive, export, and project controls.
// Excludes: Sidebar DOM widgets (sidebar.ts), project folder trees (files/project-controls.ts), and draft storage (draft-storage.ts).
import { windowAppearance } from "../shell/appearance";
import type { Toasts } from "../shell/toasts";
import { chatArchive } from "./chat-archive";
import { newChat, type Chat, type Workspace } from "./chat";
import { chatReadActions } from "./read-state-view";
import { chatExports, type ChatExportHost } from "./chat-export";
import { element } from "../shell/element";
import { projectControls, type ProjectActions, type ProjectEvent } from "../files/project-controls";
import type { Appearance, ChatSettings, Draft, Drafts, Project, ServerEvent } from "../protocol";
import { removalDialog } from "./removal";
import { chatTitleEditor, type TitleTarget } from "./chat-rename";
import {
  chatMenu,
  type ChatActions,
  chatNumbers,
  collapsible,
  markApproval,
  sectionActivity,
  sidebarOptions,
  sidebarRow,
  syncSidebarRow,
} from "./sidebar";

export type SidebarShortcuts = {
  currentActions: ChatActions;
  projectName: (id: string) => string | undefined;
  openFolder: () => void;
  moveInSidebar: (previous: boolean) => void;
  toggleSidebar: () => void;
  dismissSidebar: () => void;
  overlayOpen: () => boolean;
  toggleTheme: () => void;
  archives: ReturnType<typeof chatArchive>;
};

type Actions = ProjectActions & Pick<ChatExportHost, "copyMarkdown" | "save"> & { storageStatus: () => string; toasts: Toasts };
type ListEvent = ProjectEvent | Extract<ServerEvent, { kind: "deletion" }>;

// Ready precedes history. Keep unseen chat preferences through automatic
// saves, and overlay loaded chats without ever retaining their conversation data.
export function chatSettings(chats: () => readonly Chat[]): {
  restore: (entries: readonly ChatSettings[]) => void;
  apply: (draft: Draft) => Draft;
  snapshot: () => ChatSettings[];
  forget: (id: string) => void;
} {
  let saved = new Map<string, ChatSettings>();
  return {
    restore(entries) {
      saved = new Map(entries.map(({ id, title, pinned, chatInstructions }) =>
        [id, { id, title, pinned, chatInstructions: chatInstructions ?? null }]));
    },
    apply(draft) {
      const entry = saved.get(draft.id);
      return entry
        ? { ...draft, title: entry.title, pinned: entry.pinned, chatInstructions: entry.chatInstructions }
        : draft;
    },
    snapshot() {
      const current = new Map(saved);
      for (const { id, title, pinned, hasTurns, chatInstructions } of chats()) {
        // Unsent chats carry their own settings in Drafts.items. Sending a
        // started draft transfers its preferences to this collection. Historical
        // turn captures never supply or replace the current preference.
        if (hasTurns && (title !== null || pinned || chatInstructions)) {
          current.set(id, { id, title, pinned, chatInstructions: chatInstructions ?? null });
        }
        else current.delete(id);
      }
      return [...current.values()];
    },
    forget(id) { saved.delete(id); },
  };
}

export function chatList(workspace: Workspace, actions: Actions): {
  shortcuts: SidebarShortcuts;
  add: (draft: Draft) => Chat;
  create: (text: string, model: string) => Chat;
  reveal: () => void;
  sync: (writable: boolean, activity: { chat: Chat; approval: string | null }[], historyError: string | undefined) => void;
  appearance: () => Appearance;
  chatSettings: () => ChatSettings[];
  preferences: ReturnType<typeof windowAppearance>;
  restore: (drafts: Drafts) => Chat | undefined;
  hasProject: (id: string | null) => boolean;
  deleting: (thread: string) => boolean;
  receive: (event: ListEvent) => void;
  reconcile: (registered: Project[]) => void;
  reconnect: () => void;
  disconnected: () => void;
  archives: ReturnType<typeof chatArchive>;
} {
  const { select, refresh, remember } = actions;
  const saved = chatSettings(() => workspace.chats);
  const sidebar = element("sidebar", HTMLElement);
  const prompt = element("prompt", HTMLTextAreaElement);
  const toggle = element("toggle", HTMLButtonElement);
  const optionsMenu = element("sidebar-menu", HTMLElement);
  const create = element("create", HTMLButtonElement);
  const search = element("search", HTMLButtonElement);
  const shortcuts = element("shortcuts", HTMLElement);
  const brand = element("brand", HTMLElement);
  const primary = element("primary", HTMLElement);
  const historyNotice = element("history-error", HTMLElement);
  const current = element("current", HTMLButtonElement);
  const currentTitle = element("current-title", HTMLElement);
  const previousChat = element("previous", HTMLButtonElement);
  const nextChat = element("next", HTMLButtonElement);
  const recents = element("recents", HTMLButtonElement);
  const rows = element("chats", HTMLUListElement);
  const pinnedHeading = element("pinned-heading", HTMLButtonElement);
  const pinned = element("pinned", HTMLElement);
  const pinnedRows = element("pinned-chats", HTMLUListElement);
  const rename = chatTitleEditor(element("rename", HTMLDialogElement), prompt);
  const showSectionActivity = sectionActivity();
  const narrow = matchMedia("(width < 768px)");
  let running: { button: HTMLButtonElement; approval: string | null }[] = [];

  chatNumbers(sidebar);
  const appearance = windowAppearance(
    element("pinned-group", HTMLElement),
    element("project-group", HTMLElement),
    () => {
      remember();
      refresh();
    },
  );
  sidebarOptions(
    element("sidebar-options", HTMLButtonElement),
    optionsMenu,
    element("sections-menu", HTMLElement),
    appearance.changed,
  );

  function setSidebar(open: boolean) {
    const focused = document.activeElement;
    if (!open) optionsMenu.hidePopover();
    sidebar.hidden = !open;
    if (open) {
      primary.append(create);
      brand.append(search);
    } else shortcuts.append(create, search);
    if (focused instanceof HTMLElement && (focused === create || focused === search)) {
      // Moving a control loses focus. An opening sidebar stays inert until
      // the Files layout observer has recomputed overlay availability.
      (open ? toggle : focused).focus({ preventScroll: true });
    } else if (!open && sidebar.contains(focused)) toggle.focus({ preventScroll: true });
    toggle.setAttribute("aria-expanded", String(open));
    toggle.title = open ? "Hide sidebar" : "Show sidebar";
    toggle.setAttribute("aria-label", toggle.title);
    actions.readStates.sync();
  }

  const toggleSidebar = () => { setSidebar(sidebar.hidden === true); };
  const dismissSidebar = () => { if (narrow.matches) setSidebar(false); };
  setSidebar(!narrow.matches);
  toggle.onclick = toggleSidebar;
  narrow.onchange = () => { setSidebar(!narrow.matches); };

  const showRecents = collapsible(recents, rows, () => { showSectionActivity(running); });
  const showPinned = collapsible(pinnedHeading, pinned, () => { showSectionActivity(running); });
  const projects = projectControls(workspace, actions, rows, showRecents, showPinned);
  const { groups } = projects;
  let canWrite = false;
  const archives = chatArchive(workspace, {
    ...actions,
    writable: () => canWrite,
    retryStorage: remember,
    fallback: prompt,
    container: chat => chat.pinned ? pinnedRows : groups.find(chat.project)?.list ?? rows,
    rowsChanged: chat => { groups.find(chat.project)?.refresh(); },
  });
  primary.append(archives.trigger);
  const exports = chatExports(workspace, { ...actions, archived: id => archives.archived(id) });

  const visibleChats = () => workspace.chats.filter(chat => archives.listed(chat.id));
  const position = () => workspace.active ? visibleChats().indexOf(workspace.active) : visibleChats().length;
  function moveInSidebar(previous: boolean) {
    // The sidebar presents the newest chat first.
    const neighbor = visibleChats()[position() + (previous ? 1 : -1)];
    if (neighbor) select(neighbor);
  }
  previousChat.onclick = () => { moveInSidebar(true); };
  nextChat.onclick = () => { moveInSidebar(false); };

  const deleteDialog = element("delete-chat", HTMLDialogElement);
  deleteDialog.onclose = refresh;
  const deletion = removalDialog(deleteDialog, thread => {
    if (actions.pending(thread)) return "Finish or stop this chat’s running request before deleting it.";
    if (!workspace.online || !actions.transmit({ kind: "delete", thread })) return "Reconnect and try again.";
    return null;
  }, (thread, foreground) => {
    const { chats, active } = workspace;
    const index = chats.findIndex(chat => chat.id === thread);
    if (index < 0) return;
    const [removed] = chats.splice(index, 1);
    if (!removed) return;
    archives.forget(thread);
    saved.forget(thread);
    removed.button.closest("li")?.remove();
    groups.find(removed.project)?.refresh();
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
    const group = groups.find(chat.project);
    chat.pinned = !chat.pinned;
    row.hidden = false;
    if (chat.pinned) {
      pinnedRows.prepend(row);
      showPinned();
      group?.refresh();
    } else {
      (group?.list ?? rows).prepend(row);
      if (groups.isPinned(chat.project)) showPinned();
      group?.reveal();
      if (!group) showRecents();
    }
    refresh();
    remember();
    if (document.activeElement === prompt) return;
    if (chat.button.checkVisibility()) chat.button.focus();
    else prompt.focus();
  }

  function chatActions(get: () => Chat | undefined): ChatActions {
    function titleTarget(): TitleTarget | undefined {
      const chat = get();
      if (!chat) return;
      return { button: chat.button, available: () => workspace.chats.includes(chat) && !deletion.pending(chat.id),
        apply(title) {
          chat.title = chat.button.textContent = title;
          refresh();
          remember();
        } };
    }
    function readable() {
      const chat = get();
      return chat?.hasTurns && !actions.pending(chat.id) ? chat : undefined;
    }
    return {
      ...exports.actions(get),
      archived: () => {
        const chat = get();
        return !!chat && archives.archived(chat.id);
      },
      archiveReason: () => {
        const chat = get();
        return chat ? archives.reason(chat.id, archives.archived(chat.id)) : "No chat selected.";
      },
      toggleArchive() {
        const chat = get();
        if (!chat) return;
        if (archives.archived(chat.id)) archives.restoreAndOpen(chat.id);
        else archives.archive(chat.id);
      },
      rename() {
        const target = titleTarget();
        if (!target) return;
        if (narrow.matches && target.button.checkVisibility()) rename.inline(target);
        else rename.openDialog(target);
      },
      renameInline() {
        const target = titleTarget();
        if (target && !narrow.matches) rename.inline(target);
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
      ...chatReadActions(readable, actions.readStates),
    };
  }
  const currentActions = chatActions(() => workspace.active);
  current.after(chatMenu(current, currentActions));

  function add(draft: Draft) {
    const chat = newChat(saved.apply(draft));
    workspace.chats.push(chat);
    chat.button.onclick = () => { select(chat); };
    const group = groups.find(chat.project);
    if (!group) chat.project = null;
    const list = chat.pinned ? pinnedRows : group?.list ?? rows;
    list.prepend(sidebarRow(chat.button, chatActions(() => chat)));
    archives.sync();
    return chat;
  }

  return {
    shortcuts: {
      currentActions,
      moveInSidebar,
      toggleSidebar,
      dismissSidebar,
      openFolder: projects.openFolder,
      projectName: id => groups.find(id)?.name,
      archives,
      overlayOpen: () => narrow.matches && !sidebar.hidden,
      toggleTheme: appearance.toggleTheme,
    },
    add,
    archives,
    chatSettings: saved.snapshot,
    create(text, model) {
      const chat = add({
        id: crypto.randomUUID(),
        text,
        model,
        effort: null,
        maxTokens: null,
        maxToolCalls: null,
        chatInstructions: null,
        project: workspace.project,
        title: null,
        pinned: false,
        plugins: null,
      });
      const group = groups.find(chat.project);
      if (group) group.reveal();
      else showRecents();
      chat.button.setAttribute("aria-current", "page");
      return chat;
    },
    reveal() {
      const { active, project } = workspace;
      if (active?.pinned || groups.isPinned(project)) showPinned();
      if (!active?.pinned) {
        groups.find(project)?.reveal(active?.button);
        if (active && !project) showRecents();
      }
      active?.button.setAttribute("aria-current", "page");
      dismissSidebar();
      if (!sidebar.hidden) active?.button.scrollIntoView({ block: "nearest" });
    },
    sync(writable, activity, historyError) {
      canWrite = writable;
      historyNotice.hidden = historyError === undefined;
      const { active, chats } = workspace;
      const index = position();
      previousChat.disabled = index >= visibleChats().length - 1;
      nextChat.disabled = index <= 0;
      current.hidden = !active || (!active.title && !active.hasTurns);
      currentTitle.textContent = current.hidden ? "" : active?.button.textContent ?? "";
      for (const chat of chats) {
        const state = activity.find(item => item.chat === chat);
        markApproval(chat, state?.approval ?? null);
        syncSidebarRow(chat, !!state);
      }
      running = activity.map(({ chat, approval }) => ({ button: chat.button, approval }));
      showSectionActivity(running);
      projects.sync(writable, current.hidden);
      archives.sync();
      rename.sync();
      exports.sync();
    },
    appearance: () => appearance.read(groups.pinnedIds()),
    preferences: appearance,
    restore(drafts) {
      saved.restore(drafts.chatSettings);
      appearance.restore(drafts.appearance);
      groups.restorePins(drafts.appearance.pinnedProjects);
      // A first Send can reach Rust just before its draft update is lost.
      const restored = drafts.items.map(item => workspace.chats.find(chat => chat.id === item.id) ?? add(item));
      for (const id of groups.ids()) groups.find(id)?.refresh();
      return drafts.selected === null ? undefined : restored[drafts.selected];
    },
    hasProject: id => !!groups.find(id),
    deleting: deletion.pending,
    receive(event) {
      if (event.kind === "deletion") deletion.complete(event.thread, event.removed);
      else projects.receive(event);
    },
    reconcile: projects.reconcile,
    reconnect: deletion.reconnect,
    disconnected() {
      projects.disconnected();
      deletion.disconnected();
      archives.disconnected();
    },
  };
}
