// Scope: Execute bounded block-local regular expressions in a terminable worker.
// Excludes: DOM access, application initialization, worker deadlines, and navigation.

import { REGEX_LIMITS, regexRequestSchema } from "./find-regex-protocol";
import type { RegexFindMatch } from "./find-regex-protocol";

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  const parsed = regexRequestSchema.safeParse(event.data);
  if (!parsed.success) throw new Error("Invalid regex worker request");
  const { id, request } = parsed.data;
  let pattern: RegExp;
  try {
    pattern = new RegExp(request.pattern, request.matchCase ? "gu" : "giu");
  } catch {
    globalThis.postMessage({ type: "result", id, outcome: { kind: "invalid" } });
    return;
  }
  const matches: RegexFindMatch[] = [];
  let skippedZeroWidth = false;
  let capped = false;
  for (const [block, text] of request.blocks.entries()) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (!match[0].length) {
        skippedZeroWidth = true;
        const point = text.codePointAt(pattern.lastIndex);
        pattern.lastIndex += point !== undefined && point > 0xffff ? 2 : 1;
        continue;
      }
      if (matches.length === REGEX_LIMITS.matches) {
        capped = true;
        break;
      }
      matches.push({ block, start: match.index, end: match.index + match[0].length });
    }
    if (capped) break;
  }
  globalThis.postMessage({ type: "result", id, outcome: { kind: "matches", matches, capped, skippedZeroWidth } });
});
