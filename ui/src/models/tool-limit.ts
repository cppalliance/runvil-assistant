import type { Workspace } from "../chats/chat";
import { numericLimit, type NumericLimitHost } from "./numeric-limit";
import { element } from "../shell/element";
import { MAX_TOOL_CALLS } from "../protocol";

export function toolLimit(state: Workspace, host: NumericLimitHost): { sync: () => void } {
  element("tool-limit-default-label", HTMLElement).textContent = `Default — ${String(MAX_TOOL_CALLS)} calls`;
  element("tool-limit-range", HTMLElement).textContent = `Whole number from 1 to ${String(MAX_TOOL_CALLS)}.`;
  return numericLimit(state, {
    id: "tool-limit", field: "maxToolCalls", maximum: MAX_TOOL_CALLS, defaultLabel: `Default (${String(MAX_TOOL_CALLS)})`,
  }, host);
}
