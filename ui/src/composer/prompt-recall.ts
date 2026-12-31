// Scope: Ctrl+R #prompt-recall popover search UI and native-Undo-preserving prompt replacement.
// Excludes: Underlying PromptHistory ring buffer (prompt-history.ts) and shared search-list filtering (shell/search.ts).
import type { Chat } from "../chats/chat";
import { element } from "../shell/element";
import { searchResults } from "../shell/search";

// Searching never edits the draft. Only accepting an entry replaces its text;
// files, quotes, model settings and queued work remain with their current owner.
export function promptRecall(
  prompt: HTMLTextAreaElement,
  current: () => Chat | undefined,
  writable: () => boolean,
): { sync: () => void } {
  const opener = element("recall-prompt", HTMLButtonElement);
  const panel = element("prompt-recall", HTMLElement);
  const query = element("prompt-recall-query", HTMLInputElement);
  const results = element("prompt-recall-results", HTMLElement);
  const empty = element("prompt-recall-empty", HTMLElement);
  const populate = searchResults(query, results, empty);
  let origin: {
    chat: Chat;
    text: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | undefined;
  let composing = false;
  let handoffEnter = false;
  const available = () => writable() && !current()?.queue.editing;
  const unchanged = () => origin && current() === origin.chat && prompt.value === origin.text && available();
  const close = () => { panel.hidePopover(); };

  function restoreFocus() {
    if (!unchanged() || !origin) return;
    prompt.focus({ preventScroll: true });
    prompt.setSelectionRange(origin.start, origin.end, origin.direction);
  }
  function choose(text: string) {
    if (!unchanged() || composing || !panel.matches(":popover-open")) return;
    close();
    prompt.focus();
    prompt.select();
    // Preserve WebView2's native draft undo history.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    if (document.execCommand("insertText", false, text)) return;
    prompt.setRangeText(text, 0, prompt.value.length, "end");
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function open() {
    const chat = current();
    if (!chat || !available() || document.querySelector("dialog[open]")) return;
    origin = {
      chat,
      text: prompt.value,
      start: prompt.selectionStart,
      end: prompt.selectionEnd,
      direction: prompt.selectionDirection,
    };
    composing = false;
    handoffEnter = false;
    const history = chat.history.recent();
    empty.textContent = history.length ? "No matching prompts" : "No sent prompts in this chat yet";
    populate(history.map(text => ({ title: text, choose: () => { choose(text); } })));
    panel.showPopover();
    query.focus();
  }

  opener.onclick = open;
  element("close-prompt-recall", HTMLButtonElement).onclick = () => { restoreFocus(); close(); };
  prompt.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.code !== "KeyR" || !event.ctrlKey
      || event.altKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (!event.repeat) open();
  });
  query.addEventListener("compositionstart", () => { composing = true; });
  query.addEventListener("compositionend", () => { composing = false; });
  panel.addEventListener("keydown", event => {
    // Holding the opener chord must not reload the window after focus moves.
    if (event.code === "KeyR" && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.key !== "Enter") return;
    if (event.repeat || composing || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else handoffEnter = true;
  }, true);
  panel.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (event.isComposing || composing) {
      event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    restoreFocus();
    close();
  });
  panel.addEventListener("beforetoggle", event => {
    if (event.newState !== "closed") return;
    origin = undefined;
    populate([]);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter && !panel.matches(":popover-open")) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
  return {
    sync() {
      opener.disabled = !current()?.history.recent().length || !available();
      if (origin && !unchanged()) close();
    },
  };
}
