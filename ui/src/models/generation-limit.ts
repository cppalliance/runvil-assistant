import type { Workspace } from "../chats/chat";
import { numericLimit, type NumericLimitHost } from "./numeric-limit";

export function generationLimit(state: Workspace, host: NumericLimitHost): { sync: () => void } {
  return numericLimit(state, {
    id: "generation-limit", field: "maxTokens", maximum: 4294967295, defaultLabel: "Default",
  }, host);
}
