// Scope: Global keyboard shortcut dispatch and shell command wiring across menus, command palette, chat search, and help.
// Excludes: Modal search and help lifecycles, menu popup UI, and feature command implementations.
import type { chatNavigation } from "../chats/chat-navigation";
import type { Toasts } from "./toasts";
import type { Chat, Workspace } from "../chats/chat";
import type { SidebarShortcuts } from "../chats/chat-list";
import { element } from "./element";
import { canQuitAssistant, quitAssistant } from "./app-quit";
import type { fileViewer } from "../files/file-viewer";
import type { findInView } from "../transcript/find";
import { desktopMenus } from "./menus";
import { chatSearch } from "../chats/chat-search";
import { commandPalette, type PaletteCommand } from "./command-palette";
import { searchSession } from "./search-session";
import { regionFocus } from "./region-focus";
import { keyboardHelp } from "./keyboard-help";
import { aboutDialog } from "./about";
import { nextUnreadCommand } from "../chats/unread-navigation";
import type { WindowFullscreen } from "./window-fullscreen";
import type { WindowZoom } from "./window-zoom";
import type { chatClipboard } from "./clipboard";
import type { DuplicateDraftAction } from "../chats/duplicate-draft";
import type { GoToTurnAction } from "../transcript/go-to-turn";
import type { BookmarkedTurnsAction } from "../transcript/turn-bookmarks";
import type { approvalNavigator } from "../turns/approval-navigation";

type Actions = {
  navigation: Pick<ReturnType<typeof chatNavigation>, "back" | "forward">;
  toasts: Toasts;
  duplicateDraft: () => DuplicateDraftAction | undefined;
  select: (chat?: Chat) => void;
  approvals: ReturnType<typeof approvalNavigator>;
  turn: () => { stop: (() => void) | undefined } | undefined;
  find: Pick<ReturnType<typeof findInView>, "open" | "close" | "isOpen" | "move">;
  viewer: Pick<ReturnType<typeof fileViewer>, "searchTarget" | "reopen" | "toggle" | "fullView" | "search">;
  messages: {
    move: (next: boolean) => boolean;
    goToTurn: () => GoToTurnAction | undefined;
    bookmarkedTurns: () => BookmarkedTurnsAction | undefined;
  };
  copyLastCode: () => Promise<void>;
  copyLastAnswer: ReturnType<typeof chatClipboard>["lastAnswer"];
  models: { recent: () => void; choose: () => void };
  editor: { attachPaste: (text: string) => boolean; undoQueuedEdit: () => boolean };
  activity: { toggle: () => void; isOpen: () => boolean };
  settings: () => void;
  zoom: WindowZoom;
  fullscreen: WindowFullscreen;
};

export function desktopShortcuts(
  workspace: Pick<Workspace, "active" | "chats">,
  sidebar: SidebarShortcuts,
  actions: Actions,
): void {
  const { select, find, viewer } = actions;
  const { currentActions } = sidebar;
  const prompt = element("prompt", HTMLTextAreaElement);
  const regions = regionFocus(sidebar.overlayOpen);
  const switcher = element("switcher", HTMLDialogElement);
  const create = () => {
    select();
  };
  const searchNavigation = chatSearch(
    element("chat-search", HTMLElement),
    element("query", HTMLInputElement),
    element("results", HTMLElement),
    element("no-results", HTMLElement),
    () => workspace.chats.slice().reverse().map(chat => ({
      identity: chat,
      current: workspace.active === chat,
      title: chat.button.textContent || "New chat",
      project: chat.project === null
        ? null
        : {
            id: chat.project,
            name: sidebar.projectName(chat.project) ?? "Unavailable project",
          },
      archived: sidebar.archives.archived(chat.id),
      draft: chat.text,
      body: chat.body,
      choose(row, selected) {
        if (!workspace.chats.includes(chat)) return;
        if (sidebar.archives.archived(chat.id)) {
          sidebar.archives.restoreAndOpen(chat.id, () => {
            row?.scrollIntoView({ block: "start" });
            selected?.();
          });
          return;
        }
        select(chat);
        row?.scrollIntoView({ block: "start" });
        selected?.();
      },
    })),
    prompt,
  );
  const search = () => { session.open("chats"); };
  function openFind() {
    sidebar.dismissSidebar();
    document.querySelector<HTMLElement>("#add-quote:popover-open")?.hidePopover();
    find.open(viewer.searchTarget());
  }
  const chooseModel = element("choose", HTMLButtonElement);
  const openProject = element("add-project", HTMLButtonElement);
  const attach = element("attach", HTMLButtonElement);
  const recallPrompt = element("recall-prompt", HTMLButtonElement);
  const canRecall = (chat: Chat | undefined) => !!chat && workspace.active === chat
    && workspace.chats.includes(chat) && !recallPrompt.disabled
    && prompt.checkVisibility() && !prompt.closest("[inert]");
  const showKeyboardHelp = keyboardHelp(element("keyboard", HTMLDialogElement));
  const showAbout = aboutDialog();
  const actionSearch = commandPalette(
    element("command-palette", HTMLElement),
    () => {
      const back = searchNavigation.returnAction();
      const historyBack = actions.navigation.back(), historyForward = actions.navigation.forward();
      const unread = nextUnreadCommand(workspace, sidebar.archives.archived, select);
      const answer = actions.copyLastAnswer();
      const duplicate = actions.duplicateDraft();
      const goToTurn = actions.messages.goToTurn();
      const bookmarks = actions.messages.bookmarkedTurns();
      const approval = actions.approvals.next();
      const chat = workspace.active;
      const chatAction = (run: () => void) => chat ? () => {
        if (workspace.active === chat && workspace.chats.includes(chat)) run();
      } : undefined;
      const inventory: PaletteCommand[] = [
        ...[historyBack, historyForward].flatMap(action => action ? [{ ...action, keys: action === historyBack ? "Alt+Left" : "Alt+Right" }] : []),
        { id: "new", title: "New chat", keys: "Ctrl+N", run: create },
        ...(duplicate
          ? [{ id: "duplicate:" + duplicate.id, title: "Duplicate unsent draft", run: duplicate.run }]
          : []),
        { id: "search", title: "Search chats", keys: "Ctrl+K", run: search },
        {
          id: "prompt-recall:" + (chat?.id ?? "unavailable"),
          title: "Search sent prompts",
          run: canRecall(chat) ? () => { if (canRecall(chat)) recallPrompt.click(); } : undefined,
        },
        {
          id: "search-return",
          title: "Return to search origin" + (back ? ": " + back.title : ""),
          run: back?.run,
        },
        { id: "find", title: "Find in current view", keys: "Ctrl+F", run: openFind },
        {
          id: "next-approval:" + (approval?.id ?? "unavailable"),
          title: approval?.title ?? "Next approval",
          keys: "Ctrl+Alt+Shift+A",
          run: approval ? () => { approval.run(); } : undefined,
        },
        {
          id: "go-to-turn:" + (goToTurn?.id ?? "unavailable"),
          title: "Go to turn…",
          run: goToTurn?.run,
        },
        {
          id: "bookmarked-turns:" + (bookmarks?.id ?? "unavailable"),
          title: "Bookmarked turns…",
          run: bookmarks?.run,
        },
        ...(answer
          ? [{
              id: "copy-last-answer:" + answer.id,
              title: "Copy last completed answer",
              run: () => { void answer.run(); },
            }]
          : []),
        { id: "files", title: "Toggle Files", keys: "Ctrl+Alt+B", run: () => { viewer.toggle(); } },
        { id: "file-search", title: "Search project files", keys: "Ctrl+P", run: viewer.search },
        { id: "files-full", title: "Toggle Files full view", keys: "Ctrl+Shift+F", run: viewer.fullView },
        { id: "activity", title: "Activity", keys: "Ctrl+Alt+U", run: actions.activity.toggle },
        ...(unread ? [unread] : []),
        { id: "settings", title: "Settings", keys: "Ctrl+,", run: actions.settings },
        {
          id: "model",
          title: "Choose model",
          keys: "Ctrl+Shift+M",
          run: chooseModel.disabled ? undefined : actions.models.choose,
        },
        {
          id: "project",
          title: "Open project",
          keys: "Ctrl+O",
          run: openProject.disabled ? undefined : sidebar.openFolder,
        },
        {
          id: "zoom-in",
          title: "Zoom in",
          keys: "Ctrl+=",
          run: actions.zoom.canIncrease ? () => { actions.zoom.step(1); } : undefined,
        },
        {
          id: "zoom-out",
          title: "Zoom out",
          keys: "Ctrl+-",
          run: actions.zoom.canDecrease ? () => { actions.zoom.step(-1); } : undefined,
        },
        { id: "zoom-reset", title: "Reset zoom", keys: "Ctrl+0", run: actions.zoom.reset },
        {
          id: "fullscreen",
          title: "Toggle full screen",
          keys: "F11",
          run: actions.fullscreen.available ? actions.fullscreen.toggle : undefined,
        },
        { id: "sidebar", title: "Toggle sidebar", keys: "Ctrl+B", run: sidebar.toggleSidebar },
        { id: "theme", title: "Toggle theme", run: sidebar.toggleTheme },
        { id: "keyboard-help", title: "Keyboard Shortcuts", keys: "Ctrl+/", run: showKeyboardHelp },
        { id: "recent-models", title: "Recent models", keys: "Alt+M", run: chooseModel.disabled ? undefined : actions.models.recent },
        { id: "reopen-file", title: "Reopen closed tab", keys: "Ctrl+Shift+T", run: viewer.reopen },
        { id: "copy-last-code:" + (chat?.id ?? "none"), title: "Copy last code block", keys: "Ctrl+Shift+;", run: chatAction(() => { void actions.copyLastCode(); }) },
        { id: "rename:" + (chat?.id ?? "none"), title: "Rename chat", keys: "Ctrl+Alt+R", run: chatAction(currentActions.rename) },
        { id: "pin:" + (chat?.id ?? "none"), title: currentActions.pinned() ? "Unpin chat" : "Pin chat", keys: "Ctrl+Alt+P", run: chatAction(currentActions.togglePin) },
        { id: "delete:" + (chat?.id ?? "none"), title: "Delete chat", keys: "Ctrl+Shift+Delete", run: chatAction(currentActions.remove) },
        { id: "mark-unread:" + (chat?.id ?? "none"), title: "Mark as unread", keys: "Ctrl+Shift+U", run: currentActions.unreadReason() ? undefined : chatAction(currentActions.markUnread) },
        ...(canQuitAssistant()
          ? [{
              id: "quit",
              title: "Quit Runvil Assistant",
              keys: "Ctrl+Q",
              run: () => { void quitAssistant(); },
            }]
          : []),
      ];
      return inventory.map(command => {
        const id = command.id.split(":")[0];
        let group: PaletteCommand["group"] = "App";
        if (["new", "duplicate", "rename", "pin", "delete", "mark-unread", "copy-last-code", "copy-last-answer", "prompt-recall"].includes(id ?? "")) group = "Chat";
        else if (id === "chat-history" || ["search", "search-return", "find", "go-to-turn", "bookmarked-turns", "next-approval", "unread"].includes(id ?? "")) group = "Navigation";
        else if (["files", "files-full", "activity", "sidebar", "reopen-file"].includes(id ?? "")) group = "Panels";
        else if (["project", "file-search"].includes(id ?? "")) group = "Project";
        else if (["settings", "model", "recent-models", "theme", "keyboard-help"].includes(id ?? "")) group = "Configure";
        return { ...command, group };
      });
    },
  );
  const session = searchSession(switcher, { actions: actionSearch, chats: searchNavigation.view }, prompt);
  const commands = () => { session.open("actions"); };
  element("create", HTMLButtonElement).onclick = create;
  element("search", HTMLButtonElement).onclick = search;
  desktopMenus(
    element("menus", HTMLElement),
    prompt,
    showKeyboardHelp,
    actions.toasts,
    {
      ...actions.editor,
      duplicateDraft: actions.duplicateDraft,
      chatId: () => workspace.active?.id,
      create,
      search,
      find: openFind,
      searchFiles: viewer.search,
      goToTurn: actions.messages.goToTurn,
      bookmarkedTurns: actions.messages.bookmarkedTurns,
      openFolder: sidebar.openFolder,
      canOpenFolder: () => !openProject.disabled,
      files: () => {
        viewer.toggle();
      },
      fullView: viewer.fullView,
      activity: actions.activity.toggle,
      sidebar: sidebar.toggleSidebar,
      toggleTheme: sidebar.toggleTheme,
      settings: actions.settings,
      about: showAbout,
      commands,
      zoom: actions.zoom,
      fullscreen: actions.fullscreen,
      quit: canQuitAssistant() ? () => { void quitAssistant(); } : undefined,
    },
  );

  // Observe Escape before a nested control can dismiss itself or move focus.
  // A second press immediately after dismissal should not cancel the turn.
  const openOverlaySelector = [
    "dialog[open]",
    ":popover-open",
    "#drop-target:not([hidden])",
    "#context:not(.dismissed):is(:hover, :focus-within)",
  ].join(", ");
  let ignoreStopUntil = 0;
  window.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !actions.turn()) return;
    const nested = event.target instanceof Element
      && event.target.closest("#file-viewer, #message-nav, select, .moving");
    if (
      event.repeat
      || event.timeStamp < ignoreStopUntil
      || nested
      || find.isOpen()
      || sidebar.overlayOpen()
      || document.querySelector(openOverlaySelector)
    ) {
      ignoreStopUntil = event.timeStamp + 500;
    }
  }, true);

  document.addEventListener("keydown", event => {
    if (
      event.defaultPrevented
      || event.isComposing
      || event.getModifierState("AltGraph")
      || (event.ctrlKey && event.metaKey)
    ) {
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      && (event.code === "ArrowLeft" || event.code === "ArrowRight")) {
      event.preventDefault();
      if (!event.repeat) (event.code === "ArrowLeft" ? actions.navigation.back() : actions.navigation.forward())?.run();
      return;
    }
    if (regions.handleKey(event)) return;
    if (actions.fullscreen.handleKey(event) || actions.zoom.handleKey(event)) {
      document.querySelector<HTMLElement>(".app-menu:popover-open")?.hidePopover();
      return;
    }
    if (
      (event.ctrlKey || event.metaKey)
      && event.altKey
      && !event.shiftKey
      && event.code === "KeyU"
      && (!document.querySelector("dialog[open], :popover-open") || actions.activity.isOpen())
    ) {
      event.preventDefault();
      if (!event.repeat) actions.activity.toggle();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey
      && ((event.shiftKey && event.code === "KeyP") || (!event.shiftKey && event.code === "KeyK"))) {
      event.preventDefault();
      if (!event.repeat) session.open(event.shiftKey ? "actions" : "chats");
      return;
    }
    const selectionFind = (event.ctrlKey || event.metaKey)
      && !event.altKey
      && !event.shiftKey
      && event.code === "KeyF";
    const blockingSurface = selectionFind
      ? "dialog[open], :popover-open:not(#add-quote)"
      : "dialog[open], :popover-open";
    if (document.querySelector(blockingSurface)) return;
    const primary = event.ctrlKey || event.metaKey;
    const plainEscape = event.key === "Escape" && !primary && !event.shiftKey && !event.altKey;
    const { active } = workspace;
    function once(run: () => void) {
      event.preventDefault();
      if (!event.repeat) run();
    }

    const findGesture = !event.altKey && (
      (primary && event.code === "KeyG") || (!primary && event.key === "F3")
    );
    if (findGesture) {
      event.preventDefault();
      find.move(event.shiftKey);
      return;
    }
    if (plainEscape && find.isOpen()) {
      event.preventDefault();
      find.close();
      return;
    }
    if (primary && event.altKey && event.code === "KeyA") {
      once(() => { (event.shiftKey ? actions.approvals.next() : actions.approvals.review())?.run(); });
      return;
    }
    if (primary && event.altKey && !event.shiftKey) {
      const previous = event.code === "BracketLeft" || event.code === "ArrowLeft";
      const next = event.code === "BracketRight" || event.code === "ArrowRight";
      if (event.code === "KeyB") {
        if (!event.repeat && viewer.toggle()) event.preventDefault();
      } else if (event.code === "KeyP" && active) {
        once(currentActions.togglePin);
      } else if (event.code === "KeyR" && active) {
        once(currentActions.rename);
      } else if (previous || next) {
        event.preventDefault();
        sidebar.moveInSidebar(previous);
      }
      return;
    }
    if (plainEscape) {
      if (sidebar.overlayOpen()) {
        sidebar.dismissSidebar();
        prompt.focus();
      } else if (event.timeStamp >= ignoreStopUntil && document.hasFocus()) {
        const stop = actions.turn()?.stop;
        if (stop) {
          event.preventDefault();
          stop();
        }
      }
      return;
    }
    if (event.altKey) {
      if (primary || event.shiftKey) return;
      if (event.code === "KeyM") {
        once(actions.models.recent);
      } else if (
        (event.key === "ArrowUp" || event.key === "ArrowDown")
        && !(event.target instanceof HTMLSelectElement)
        && !find.isOpen()
        && actions.messages.move(event.key === "ArrowDown")
      ) {
        event.preventDefault();
      }
      return;
    }
    if (!primary) return;
    if (event.shiftKey) {
      switch (event.code) {
        case "KeyF":
          once(viewer.fullView);
          break;
        case "KeyM":
          once(() => {
            if (!chooseModel.disabled) actions.models.choose();
          });
          break;
        case "KeyA":
          once(() => {
            if (active && workspace.active === active && !currentActions.archiveReason()) {
              currentActions.toggleArchive();
            }
          });
          break;
        case "Semicolon":
          once(() => {
            void actions.copyLastCode();
          });
          break;
        case "KeyT":
          once(viewer.reopen);
          break;
        case "KeyU":
          once(currentActions.markUnread);
          break;
        case "Delete":
          if (active) once(currentActions.remove);
          break;
        case "KeyS":
          once(sidebar.toggleSidebar);
          break;
      }
      return;
    }
    if (event.code === "Comma") {
      once(actions.settings);
    } else if (event.code === "KeyU") {
      const editingElsewhere = event.target instanceof Element
        && event.target !== prompt
        && event.target.closest("input, textarea, select, [contenteditable]");
      if (!editingElsewhere) once(() => { if (!attach.disabled) attach.click(); });
    } else if (event.code === "KeyF") {
      once(openFind);
    } else if (event.code === "KeyP") {
      once(viewer.search);
    } else if (event.code === "KeyO") {
      once(() => {
        if (!openProject.disabled) sidebar.openFolder();
      });

    } else if (event.code === "KeyB") {
      once(sidebar.toggleSidebar);
    } else if (event.code === "KeyN") {
      once(create);
    } else if (event.code === "KeyQ" && canQuitAssistant()) {
      once(() => {
        void quitAssistant();
      });
    }
  });
}
