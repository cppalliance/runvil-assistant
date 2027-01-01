// Scope: Supersession, validation, and deadlines for one isolated regex search.
// Excludes: Regex execution, DOM currency, Find controls, and source collection.

import { REGEX_LIMITS, regexReplySchema } from "./find-regex-protocol";
import type { RegexFindOutcome, RegexFindRequest, RegexFindResult } from "./find-regex-protocol";

export interface RegexFind {
  search: (request: RegexFindRequest) => Promise<RegexFindResult>;
  cancel: () => void;
}

// Every terminal outcome retires its fresh worker. Expected failures resolve,
// including cancellation; suspended clients settle when execution resumes.
export function regexFind(): RegexFind {
  let cancel = () => {};
  let sequence = 0;
  return {
    cancel: () => { cancel(); },
    search(request) {
      cancel();
      return new Promise(resolve => {
        const id = ++sequence;
        const deadline = performance.now() + REGEX_LIMITS.milliseconds;
        let worker: Worker | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let settled = false;
        const finish = (outcome: RegexFindOutcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          worker?.terminate();
          cancel = () => {};
          resolve({ ...outcome, request });
        };
        cancel = () => { finish({ kind: "cancelled" }); };
        if (request.pattern.length > REGEX_LIMITS.pattern) {
          finish({ kind: "oversized", limit: "pattern" });
          return;
        }
        if (request.blocks.length > REGEX_LIMITS.blocks) {
          finish({ kind: "oversized", limit: "blocks" });
          return;
        }
        if (request.blocks.reduce((sum, block) => sum + block.length, 0) > REGEX_LIMITS.source) {
          finish({ kind: "oversized", limit: "source" });
          return;
        }
        try {
          worker = new Worker("/find-regex-worker.js", { type: "module" });
          timer = setTimeout(() => { finish({ kind: "timeout" }); }, Math.max(0, deadline - performance.now()));
          worker.onerror = event => { event.preventDefault(); finish({ kind: "unavailable" }); };
          worker.onmessageerror = () => { finish({ kind: "unavailable" }); };
          worker.onmessage = (event: MessageEvent<unknown>) => {
            if (performance.now() >= deadline) { finish({ kind: "timeout" }); return; }
            const reply = regexReplySchema.safeParse(event.data);
            if (!reply.success || reply.data.id !== id) { finish({ kind: "unavailable" }); return; }
            const outcome = reply.data.outcome;
            if (outcome.kind === "matches") {
              if (outcome.capped && outcome.matches.length !== REGEX_LIMITS.matches) {
                finish({ kind: "unavailable" });
                return;
              }
              let lastBlock = -1;
              let lastEnd = 0;
              for (const match of outcome.matches) {
                const text = request.blocks[match.block];
                if (text === undefined || match.start >= match.end || match.end > text.length || match.block < lastBlock || (match.block === lastBlock && match.start < lastEnd)) {
                  finish({ kind: "unavailable" });
                  return;
                }
                lastBlock = match.block;
                lastEnd = match.end;
              }
            }
            finish(outcome);
          };
          worker.postMessage({ type: "search", id, request });
        } catch {
          finish({ kind: "unavailable" });
        }
      });
    },
  };
}
