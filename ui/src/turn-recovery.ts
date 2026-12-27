import { z } from "zod";
import type { RestoredTurn, TurnKey } from "./protocol";

// This window can retrieve its pending turn only from the same authenticated
// server. Never put a credential, prompt, attachment or decision in storage.
const storageKey = "runvil.pendingTurn";
const stopKey = "runvil.pendingStop";
const projectKey = "runvil.activeProject";
const key = z.object({ thread: z.uuid(), id: z.uuid() });

// A new project chat has no saved draft until the first keystroke.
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

function readKey(name: string): TurnKey | null {
  try {
    const saved = sessionStorage.getItem(name);
    if (saved) return key.parse(JSON.parse(saved) as unknown);
  } catch {
    // Ignore stale data and profiles that disallow browser storage.
  }
  return null;
}

function writeKey(name: string, turn: TurnKey | null) {
  try {
    if (turn) sessionStorage.setItem(name, JSON.stringify({ thread: turn.thread, id: turn.id }));
    else sessionStorage.removeItem(name);
    return true;
  } catch {
    // A storage failure must not interrupt normal socket recovery.
    return false;
  }
}

export function interruptedTurn(): TurnKey | null {
  return readKey(storageKey);
}

export function rememberTurn(turn: TurnKey | null): void {
  writeKey(storageKey, turn);
  writeKey(stopKey, null);
}

// The one remaining Stop retry belongs to this exact turn, even across reloads.
export function interruptedStop(turn: TurnKey): boolean {
  const stop = readKey(stopKey);
  return stop?.thread === turn.thread && stop.id === turn.id;
}

export function rememberStop(turn: TurnKey | null): boolean {
  return writeKey(stopKey, turn);
}

const attachment = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), name: z.string(), text: z.string() }),
  z.object({ kind: z.literal("toolFile"), name: z.string(), text: z.string() }),
  z.object({ kind: z.literal("image"), data: z.string().regex(/^data:image\/(?:jpeg|png);base64,/) }),
]);

export const restoredTurn = z.object({
  input: key.extend({
    project: z.string().nullable(), model: z.string(), effort: z.string().nullable(),
    mcp: z.string().nullable(), instructions: z.object({ path: z.string(), text: z.string() }).nullable(),
    prompt: z.string(), quotes: z.array(z.string()), files: z.array(attachment),
  }),
  followUp: z.string(),
  queue: z.array(z.object({ id: z.string(), text: z.string() })).max(8),
  steering: z.string().nullable(),
  elapsedMs: z.uint32(),
}) satisfies z.ZodType<RestoredTurn>;
