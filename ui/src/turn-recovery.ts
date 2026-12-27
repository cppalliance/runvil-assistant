import { z } from "zod";
import type { RestoredTurn, TurnKey } from "./protocol";

// This window can retrieve its pending turn only from the same authenticated
// server. Never put a credential, prompt, attachment or decision in storage.
const storageKey = "runvil.pendingTurn";
const key = z.object({ thread: z.uuid(), id: z.uuid() });

export function interruptedTurn(): TurnKey | null {
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (saved) return key.parse(JSON.parse(saved) as unknown);
  } catch {
    // Ignore stale data and profiles that disallow browser storage.
  }
  return null;
}

export function rememberTurn(turn: TurnKey | null): void {
  try {
    if (turn) sessionStorage.setItem(storageKey, JSON.stringify({ thread: turn.thread, id: turn.id }));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // A storage failure must not interrupt normal socket recovery.
  }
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
  elapsedMs: z.uint32(),
}) satisfies z.ZodType<RestoredTurn>;
