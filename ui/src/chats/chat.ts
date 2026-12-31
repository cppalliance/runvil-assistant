// Scope: Chat and Workspace records, initial chat construction, non-blank message detection, and button title derivation.
// Excludes: Sidebar row menus and badges (sidebar.ts), turn execution state (turns/), and draft persistence (draft-storage.ts).
import type { Selection } from "../composer/attachment";
import { FollowUps, type Outgoing } from "../composer/follow-ups";
import { PromptHistory } from "../composer/prompt-history";
import type { Draft, Instructions } from "../protocol";
import type { Usage } from "../models/context";

// A chat has a first message as soon as it starts or recovers a turn.
// A failed or interrupted turn still belongs to its transcript.
export type Chat = Omit<Draft, "id"> & {
  readonly id: string;
  hasTurns: boolean;
  queue: FollowUps;
  history: PromptHistory;
  richPreview?: boolean;
  mcp?: string;
  instructions?: Instructions;
  quotes: string[];
  button: HTMLButtonElement;
  body: HTMLElement;
  scroll: number | null;
  selection?: Selection;
  usage?: Usage;
  lastOutcome?: "Completed" | "Incomplete" | "Failed" | "Stopped" | "Interrupted";
};

export type Workspace = {
  online: boolean;
  readonly chats: Chat[];
  active: Chat | undefined;
  project: string | null;
};

export function newChat(draft: Draft): Chat {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "New chat";
  const chat: Chat = {
    ...draft,
    button,
    body: document.createElement("div"),
    scroll: null,
    hasTurns: false,
    queue: new FollowUps(),
    history: new PromptHistory(),
    quotes: [],
  };
  labelDraft(chat);
  return chat;
}

// Rust treats Next Line as whitespace. One blank row invalidates the saved queue.
export function hasMessage(text: string): boolean {
  return /[^\s\u0085]/u.test(text);
}

export function labelDraft(chat: Chat): void {
  chat.button.textContent = chat.title || chat.text.replace(/^[\s\u0085]+/u, "").split("\n")[0]?.trimEnd() || "New chat";
}

// Image-only input has no draft text from which to derive a first-turn title.
// The same fallback applies when history restores its original attachments.
export function labelMessage(chat: Chat, message: Pick<Outgoing, "prompt" | "files">): void {
  if (!chat.hasTurns && !chat.title && !hasMessage(message.prompt)
    && message.files.some(file => file.payload.kind === "image")) chat.button.textContent = "Image message";
}
