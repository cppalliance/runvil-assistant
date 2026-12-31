// Scope: Window-local sessionStorage keys for active project, selected chat, pending turn IDs, Stop retries, and RestoredTurn validation.
// Excludes: Live turn state transitions and replay cursors (turn-controller.ts) and workspace draft persistence (chats/draft-storage.ts).

import { z } from "zod";
import { chatInstructionsText } from "../composer/chat-instructions";
import { MAX_RECOVERED_CHATS, MAX_TOOL_CALLS } from "../protocol";
import type { RestoredTurn, TurnKey } from "../protocol";

// This window can retrieve its pending turn only from the same authenticated
// server. Never put a credential, prompt, attachment or decision in storage.
const storageKey = "runvil.pendingTurn";
const stopKey = "runvil.pendingStop";
const projectKey = "runvil.activeProject";
const selectionKey = "runvil.selectedChat";
const key = z.object({ thread: z.uuid(), id: z.uuid() });

// A fresh project chat saves a draft after the first keystroke.
// Keep just the opaque selection through a reload of this window.
export function rememberProject(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(projectKey, id);
    else sessionStorage.removeItem(projectKey);
  } catch {
    // Browser storage is optional. The current window can still work.
  }
}

export function selectedProject(): string | null {
  try {
    return sessionStorage.getItem(projectKey);
  } catch {
    return null;
  }
}

export function rememberChat(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(selectionKey, id);
    else sessionStorage.removeItem(selectionKey);
  } catch {
    // Selection recovery is optional.
  }
}

export function selectedChat(): string | null {
  try {
    return sessionStorage.getItem(selectionKey);
  } catch {
    return null;
  }
}

function readKeys(name: string): TurnKey[] {
  try {
    const saved = sessionStorage.getItem(name);
    if (saved) return z.array(key).max(MAX_RECOVERED_CHATS).parse(JSON.parse(saved) as unknown);
  } catch {
    // Ignore stale data and profiles that disallow browser storage.
  }
  return [];
}

function writeKeys(name: string, turns: TurnKey[]) {
  try {
    if (turns.length) {
      sessionStorage.setItem(name, JSON.stringify(turns.map(({ thread, id }) => ({ thread, id }))));
    } else {
      sessionStorage.removeItem(name);
    }
    return true;
  } catch {
    // A storage failure must not interrupt normal socket recovery.
    return false;
  }
}

export function interruptedTurns(): TurnKey[] {
  return readKeys(storageKey);
}

export function rememberTurn(turn: TurnKey): void {
  writeKeys(storageKey, [...readKeys(storageKey).filter(item => item.thread !== turn.thread), turn]);
  forgetStop(turn);
}

export function forgetTurn(turn: TurnKey): void {
  writeKeys(storageKey, readKeys(storageKey).filter(item => item.thread !== turn.thread || item.id !== turn.id));
  forgetStop(turn);
}

// Each exact turn has its own one remaining Stop retry, including after reload.
export function interruptedStop(turn: TurnKey): boolean {
  return readKeys(stopKey).some(item => item.thread === turn.thread && item.id === turn.id);
}

export function rememberStop(turn: TurnKey): boolean {
  return writeKeys(stopKey, [...readKeys(stopKey).filter(item => item.thread !== turn.thread), turn]);
}

export function forgetStop(turn: TurnKey): boolean {
  return writeKeys(stopKey, readKeys(stopKey).filter(item => item.thread !== turn.thread || item.id !== turn.id));
}

const attachment = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), name: z.string(), text: z.string() }),
  z.object({ kind: z.literal("toolFile"), name: z.string(), text: z.string() }),
  z.object({ kind: z.literal("image"), data: z.string().regex(/^data:image\/(?:jpeg|png);base64,/) }),
]);

export const restoredTurn = z.object({
  input: key.extend({
    project: z.string().nullable(),
    model: z.string(),
    effort: z.string().nullable(),
    maxTokens: z.uint32().positive().nullable(),
    maxToolCalls: z.int().min(1).max(MAX_TOOL_CALLS).nullable().default(null),
    chatInstructions: chatInstructionsText,
    mcp: z.string().nullable(),
    instructions: z.object({ path: z.string(), text: z.string() }).nullable(),
    plugins: z.array(z.string()).nullable(),
    prompt: z.string(),
    quotes: z.array(z.string()),
    files: z.array(attachment),
  }),
  followUp: z.string(),
  queue: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        plugins: z.array(z.string()).nullable(),
      }),
    )
    .max(8),
  steering: z.string().nullable(),
  elapsedMs: z.uint32(),
}) satisfies z.ZodType<RestoredTurn>;
