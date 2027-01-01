// Scope: Bounded messages and outcomes for the isolated in-view regex worker.
// Excludes: Host protocols, worker lifetime, DOM snapshots, and Find presentation.

import { z } from "zod";

export const REGEX_LIMITS = { pattern: 512, source: 2 * 1024 * 1024, blocks: 20_000, matches: 1000, milliseconds: 1000 } as const;

export interface RegexFindRequest {
  readonly pattern: string;
  readonly matchCase: boolean;
  readonly blocks: readonly string[];
}

const matchSchema = z.object({ block: z.int().nonnegative(), start: z.int().nonnegative(), end: z.int().positive() });
export type RegexFindMatch = z.infer<typeof matchSchema>;
const outcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("matches"), matches: z.array(matchSchema).max(REGEX_LIMITS.matches), capped: z.boolean(), skippedZeroWidth: z.boolean() }),
  z.object({ kind: z.literal("invalid") }),
]);
export type RegexFindOutcome = z.infer<typeof outcomeSchema>
  | { readonly kind: "timeout" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "oversized"; readonly limit: "pattern" | "source" | "blocks" };
export type RegexFindResult = RegexFindOutcome & { readonly request: RegexFindRequest };

export const regexRequestSchema = z.object({
  type: z.literal("search"), id: z.int().nonnegative(),
  request: z.object({ pattern: z.string().max(REGEX_LIMITS.pattern), matchCase: z.boolean(),
    blocks: z.array(z.string()).max(REGEX_LIMITS.blocks).refine(blocks => blocks.reduce((sum, block) => sum + block.length, 0) <= REGEX_LIMITS.source),
  }),
});
export const regexReplySchema = z.object({ type: z.literal("result"), id: z.int().nonnegative(), outcome: outcomeSchema });
