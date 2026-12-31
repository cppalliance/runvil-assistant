// Scope: Draft creation gestures wiring message-to-draft actions, duplicate-draft notice, and prompt caret placement.
// Excludes: Unsent-draft duplication logic (duplicate-draft.ts) and transcript context-menu trigger (composer/message-draft.ts).
import type { Chat, Workspace } from "./chat";
import type { chatList } from "./chat-list";
import { duplicateDrafts, type DuplicateDraftAction } from "./duplicate-draft";
import { messageDrafts } from "../composer/message-draft";

// Both gestures open an unsent draft through the ordinary list and selection
// owners. Only Duplicate carries the current rich input and model choices.
export function draftActions(
  workspace: Workspace,
  transcript: HTMLElement,
  prompt: HTMLTextAreaElement,
  host: {
    list: Pick<ReturnType<typeof chatList>, "add" | "create">;
    select: (chat: Chat) => void;
    defaultModel: () => string;
    available: (chat: Chat) => boolean;
  },
): () => DuplicateDraftAction | undefined {
  const notice = document.createElement("p");
  notice.id = "duplicate-draft-notice";
  notice.className = "window-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  document.body.append(notice);
  let timer: number | undefined;
  function end() {
    prompt.setSelectionRange(prompt.value.length, prompt.value.length);
  }
  messageDrafts(transcript, text => {
    host.select(host.list.create(text, host.defaultModel()));
    end();
  });
  return duplicateDrafts(workspace, {
    available: host.available,
    add: host.list.add,
    select: host.select,
    created() {
      end();
      clearTimeout(timer);
      notice.textContent = "Draft duplicated. Nothing has been sent.";
      notice.hidden = false;
      timer = window.setTimeout(() => { notice.hidden = true; }, 4000);
    },
  });
}
