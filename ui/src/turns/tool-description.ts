// Scope: ToolDescription type and literal `<dl>` rendering of plugin permission metadata with project-path navigation buttons.
// Excludes: Interactive approval buttons (activity.ts), completed output disclosures (activity-history.ts), and Markdown copy formatting (transcript/conversation-copy.ts).

import { isProjectPath, referenceButton } from "../files/project-reference";
import type { TurnEvent } from "../protocol";

export type Permission = Extract<TurnEvent, { kind: "permission" }>;
export type ToolDescription = {
  step: number;
  tool: string;
  permissions: { request: Permission; approved?: boolean }[];
};

// Plugin descriptions are literal public text, never interpreted as Host policy.
export function permissionDetails(request: Permission, navigate = false): HTMLDListElement {
  const details = document.createElement("dl");
  details.className = "permission-details";
  const fields: [string, string][] = [
    ["Action", request.action],
    ["Target", request.target],
    ...request.details,
  ];
  for (const [index, [label, value]] of fields.entries()) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    if (navigate && index === 1 && isProjectPath(value)) {
      description.append(referenceButton(value));
    } else {
      description.textContent = value;
    }
    details.append(term, description);
  }
  return details;
}
