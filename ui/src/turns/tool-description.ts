// Scope: ToolDescription type and literal permission metadata rendering with project-path buttons and Reason web links.
// Excludes: Interactive approval buttons (activity.ts), completed output disclosures (activity-history.ts), and Markdown copy formatting (transcript/conversation-copy.ts).

import { isProjectPath, referenceButton } from "../files/project-reference";
import type { TurnEvent } from "../protocol";
import { webLink } from "../shell/web-links";

export type Permission = Extract<TurnEvent, { kind: "permission" }>;
export type ToolDescription = {
  step: number;
  tool: string;
  permissions: { request: Permission; approved?: boolean }[];
};

function reasonText(description: HTMLElement, value: string) {
  let offset = 0;
  for (const match of value.matchAll(/\bhttps?:\/\/[^\s"'<>]+/giu)) {
    let text = match[0];
    while (text) {
      const end = text.at(-1) ?? "";
      const start = end === ")" ? "(" : end === "]" ? "[" : end === "}" ? "{" : undefined;
      if (!/[.,;:!?]/u.test(end) && (!start || text.split(end).length <= text.split(start).length)) break;
      text = text.slice(0, -1);
    }
    const link = webLink(text);
    if (!link) continue;
    link.textContent = text;
    description.append(value.slice(offset, match.index), link);
    offset = match.index + text.length;
  }
  description.append(value.slice(offset));
}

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
    } else if (label === "Reason") {
      reasonText(description, value);
    } else {
      description.textContent = value;
    }
    details.append(term, description);
  }
  return details;
}
