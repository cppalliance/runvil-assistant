// Scope: Coordinator for the prompt textarea, Send/Queue/Stop controls, follow-up queue actions, prompt recall, and draft restoration.
// Excludes: Attachment/file wiring (composer-files.ts), model/plugin controls (models/model-controls.ts), capability policy (composer-actions.ts), and FollowUps state (follow-ups.ts).
import { element } from "../shell/element";
import { hasMessage, labelDraft, type Chat, type Workspace } from "../chats/chat";
import { composerContents, fitsPrompt, samePlugins, type Outgoing, type QueuedMessage } from "./follow-ups";
import { queueView } from "./queue-view";
import type { Pending } from "../turns/pending-turn";
import type { TurnController } from "../turns/turn-controller";
import { submitKey, type ComposerActions } from "./composer-actions";
import type { SendKey } from "../protocol";
import { queuedReferenceActions, type SavedQueueActions } from "./queued-references";
import { promptRecall } from "./prompt-recall";
import { composerExpand } from "./composer-expand";
import { queuedEdit } from "./queued-edit";
import { chatInstructions } from "./chat-instructions";

type Host = {
  actions: () => ComposerActions;
  ensureChat: () => Chat;
  chooseModel: () => void;
  remember: () => void;
  refresh: () => void;
  scrollToEnd: () => void;
  sendKey: () => SendKey;
  beforeExpand: () => void;
  clearAttachmentUndo: () => void;
  canRestoreText: (chat: Chat) => boolean;
  queued: SavedQueueActions;
};

// Render the shared Send/Queue policy without dispatching either action.
function composerControls(
  send: HTMLButtonElement,
  queue: HTMLButtonElement,
  sendKey: () => SendKey,
): (available: ComposerActions) => void {
  const notice = element("effort-notice", HTMLElement);
  return ({ running, escapeStops: shortcut, problem, send: sendAction, queue: queueAction }) => {
    const action = running ? "Stop" : "Send";
    const gesture = sendKey() === "ctrlEnter" ? "Ctrl+Enter" : "Enter";
    send.title = shortcut ? "Stop (Esc)" : running ? action : `Send (${gesture})`;
    send.setAttribute("aria-label", action);
    if (shortcut) send.setAttribute("aria-keyshortcuts", "Escape");
    else if (!running) send.setAttribute("aria-keyshortcuts", gesture === "Enter" ? "Enter" : "Control+Enter");
    else send.removeAttribute("aria-keyshortcuts");
    send.classList.toggle("stop", running);
    send.hidden = sendAction === "hidden";
    send.disabled = sendAction === "hidden" || sendAction === "disabled";
    queue.hidden = queueAction === "hidden";
    queue.disabled = queueAction === "disabled";
    if (notice.textContent !== problem) {
      notice.textContent = problem;
      notice.hidden = !problem;
    }
  };
}

export function composer(
  workspace: Workspace,
  prompt: HTMLTextAreaElement,
  controller: TurnController,
  {
    actions,
    ensureChat,
    chooseModel,
    remember,
    refresh,
    scrollToEnd,
    sendKey,
    beforeExpand,
    clearAttachmentUndo,
    canRestoreText,
    queued,
  }: Host,
): {
  sync: (available: ComposerActions) => void;
  collapseEditor: () => void;
  undoQueuedEdit: () => boolean;
  restorePrompt: (turn: Pending) => boolean;
  restorePlainText: (chat: Chat, text: string, focus?: boolean) => boolean;
  retractRetryDraft: (turn: Pending) => void;
} {
  const send = element("send", HTMLButtonElement);
  const queue = element("queue", HTMLButtonElement);
  const showQueue = queueView(
    element("follow-ups", HTMLElement),
    element("follow-up", HTMLTemplateElement),
    prompt,
    {
      refresh: controller.refreshFollowUps,
      canEdit: () => actions().canEdit,
      edit: editQueued,
      steer: controller.steerQueued,
      resume: controller.resumeQueue,
      writable: () => actions().writable,
      steerReason: message => controller.current && !samePlugins(message.plugins, controller.current.plugins)
        ? "Next turn only: this message uses different plugins." : "",
      references: queuedReferenceActions(workspace, {
        ...queued,
        writable: canRestoreText,
        busy: chat => controller.all.some(turn => turn.chat === chat),
        restore(chat, text) {
          showText(chat, text, true);
          refresh();
          remember();
        },
      }),
    },
  );
  const showControls = composerControls(send, queue, sendKey);
  const recallPrompts = promptRecall(prompt, () => workspace.active, () => actions().writable);
  const expandedEditor = composerExpand(prompt, {
    current: () => workspace.active,
    writable: () => actions().writable,
    editingQueued: () => !!workspace.active?.queue.editing,
    startDraft() {
      beforeExpand();
      ensureChat();
    },
  });
  const editControls = queuedEdit(queue, prompt, {
    current: () => workspace.active,
    writable: () => actions().writable,
    finish: finishQueuedEdit,
  });
  const guidance = chatInstructions(workspace, {
    ensureChat,
    available: () => actions().writable && !workspace.active?.queue.editing,
    changed() {
      remember();
      refresh();
    },
  });

  function sync(available: ComposerActions) {
    prompt.readOnly = !available.writable;
    showControls(available);
    showQueue(workspace.active?.queue, available.canResume, available.canSteer);
    recallPrompts.sync();
    expandedEditor.sync();
    editControls.sync();
    guidance.sync();
  }

  prompt.oninput = () => {
    const { current: pending } = controller;
    prompt.setCustomValidity("");
    if (pending && pending.chat === workspace.active && !workspace.active.queue.editing) delete pending.retryDraft;
    if (!workspace.active && hasMessage(prompt.value)) ensureChat();
    if (workspace.active) {
      workspace.active.history.reset();
      workspace.active.text = prompt.value;
      if (!workspace.active.hasTurns) {
        labelDraft(workspace.active);
      }
    }
    refresh();
    if (pending && pending.chat === workspace.active) controller.rememberFollowUp();
    else remember();
  };

  function submit() {
    const chat = workspace.active;
    if (!chat) return;
    switch (actions().send) {
      case "hidden":
      case "disabled":
        return;
      case "stop":
        controller.stopTurn();
        return;
      case "choose":
        chooseModel();
        return;
      case "send":
        break;
    }
    const message = draft(chat);
    if (!message || !controller.submit(chat, message)) return;
    delete chat.mcp;
    delete chat.instructions;
    clearDraft(chat);
    remember();
    scrollToEnd();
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
    clearAttachmentUndo();
    expandedEditor.collapse();
    const pending = controller.current;
    if (pending?.chat === chat) delete pending.retryDraft;
    chat.history.reset();
    delete chat.selection;
    chat.quotes = [];
    prompt.value = chat.text = "";
    prompt.setCustomValidity("");
    controller.refreshFollowUps();
    prompt.focus();
  }

  function loadComposer(chat: Chat, message: Outgoing) {
    clearAttachmentUndo();
    chat.history.reset();
    prompt.value = chat.text = message.prompt;
    chat.quotes = message.quotes;
    chat.plugins = message.plugins ? [...message.plugins] : null;
    if (message.files.length) chat.selection = { kind: "ready", files: message.files };
    else delete chat.selection;
    prompt.setCustomValidity("");
    controller.refreshFollowUps();
    prompt.focus();
  }

  function editQueued(message: QueuedMessage) {
    if (!workspace.active || !actions().canEdit) return;
    if (!workspace.active.queue.beginEdit(message, {
      ...composerContents(workspace.active),
      start: prompt.selectionStart, end: prompt.selectionEnd, direction: prompt.selectionDirection,
    })) return;
    loadComposer(workspace.active, message);
    prompt.setSelectionRange(message.prompt.length, message.prompt.length);
  }

  function finishQueuedEdit(chat: Chat, message?: Outgoing) {
    const saved = chat.queue.finishEdit(controller.current?.chat === chat, message);
    loadComposer(chat, saved);
    prompt.setSelectionRange(saved.start, saved.end, saved.direction);
  }

  function queueDraft() {
    const { queue } = actions();
    if (!workspace.active || (queue !== "add" && queue !== "save")) return;
    const message = draft(workspace.active);
    if (!message) return;
    if (workspace.active.queue.editing) {
      finishQueuedEdit(workspace.active, message);
      return;
    }
    if (!workspace.active.queue.add(message)) {
      prompt.setCustomValidity("You can queue up to 8 messages.");
      prompt.reportValidity();
      return;
    }
    clearDraft(workspace.active);
  }

  function restorePrompt(turn: Pending) {
    const { chat } = turn;
    // New plugin choices, a server or an instruction file belong to the next manual send.
    // Never combine it with retry text from a different, queued turn.
    if (chat.queue.editing || chat.text || chat.selection || chat.quotes.length || chat.mcp || chat.instructions
      || !samePlugins(chat.plugins, turn.plugins)) return false;
    if (chat === workspace.active) clearAttachmentUndo();
    chat.text = turn.prompt;
    chat.plugins = turn.plugins ? [...turn.plugins] : null;
    chat.quotes = turn.quotes;
    if (turn.files.length) chat.selection = { kind: "ready", files: turn.files };
    if (chat === workspace.active) {
      prompt.value = chat.text;
    }
    return true;
  }

  function restorePlainText(chat: Chat, text: string, focus = false) {
    if (!workspace.online || !canRestoreText(chat) || controller.all.some(turn => turn.chat === chat) || chat.text
      || chat.selection || chat.quotes.length || chat.mcp || chat.instructions
      || chat.queue.editing || chat.queue.messages.length || chat.queue.steering
      || !hasMessage(text) || !fitsPrompt(text)) return false;
    showText(chat, text, focus);
    return true;
  }

  function showText(chat: Chat, text: string, focus: boolean) {
    if (chat === workspace.active) {
      clearAttachmentUndo();
      expandedEditor.collapse();
    }
    chat.history.reset();
    chat.text = text;
    if (chat === workspace.active) {
      prompt.value = text;
      if (focus) prompt.focus();
    }
  }

  function retractRetryDraft(turn: Pending) {
    if (!turn.retryDraft) return;
    const { chat } = turn;
    const current = chat.selection && chat.selection.kind !== "ready" ? undefined : composerContents(chat);
    const result = chat.queue.retractRetry(turn, current);
    if (result === "keep") return;
    delete turn.retryDraft;
    if (result === "hidden") return;
    if (chat === workspace.active) clearAttachmentUndo();
    chat.text = "";
    chat.quotes = [];
    delete chat.selection;
    if (chat === workspace.active) {
      prompt.value = "";
    }
  }

  function recall(event: KeyboardEvent) {
    if (!workspace.active || workspace.active.queue.editing || event.defaultPrevented || event.isComposing
      || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
      || prompt.selectionStart !== prompt.value.length) return;
    const older = event.key === "ArrowUp";
    if (!older && event.key !== "ArrowDown") return;
    const last = workspace.active.queue.messages.at(-1);
    if (older && !prompt.value && last) {
      if (actions().canEdit) {
        event.preventDefault();
        editQueued(last);
      }
      return;
    }
    const text = workspace.active.history.step(prompt.value, older);
    if (text === undefined) return;
    event.preventDefault();
    prompt.value = workspace.active.text = text;
    prompt.setSelectionRange(text.length, text.length);
    prompt.setCustomValidity("");
    controller.refreshFollowUps();
  }

  send.onclick = submit;
  queue.onclick = queueDraft;
  prompt.onkeydown = event => {
    if (!actions().writable) return;
    recall(event);
    if (!event.defaultPrevented && !event.isComposing && event.ctrlKey && !event.altKey && !event.shiftKey
      && event.code === "KeyZ" && editControls.undo()) {
      event.preventDefault();
      return;
    }
    if (!event.defaultPrevented && submitKey(event, sendKey())) {
      event.preventDefault();
      if (event.repeat) return;
      if (workspace.active?.queue.editing) queueDraft();
      else if (!controller.current) submit();
      else if (event.ctrlKey && !event.altKey && !event.metaKey) queueDraft();
    }
  };

  return {
    sync,
    collapseEditor: expandedEditor.collapse,
    undoQueuedEdit: editControls.undo,
    restorePrompt,
    restorePlainText,
    retractRetryDraft,
  };
}
