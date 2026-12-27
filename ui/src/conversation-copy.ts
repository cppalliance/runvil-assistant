import type { Picked } from "./attachment";
import type { Outcome } from "./protocol";
import type { ToolDescription } from "./tool-description";

// Bind the original public text to each transcript row. A detached chat
// remains copyable, and deleting a chat releases its records with its DOM.
type TurnText = {
  segments: { question: string; updates: string[] }[];
  result: string;
};
const records = new WeakMap<Element, TurnText>();

function clean(text: string): string {
  return text.replace(/\r\n?/gu, "\n").trim();
}

function code(text: string): string {
  let width = 1;
  for (const match of text.matchAll(/`+/gu)) width = Math.max(width, match[0].length + 1);
  const fence = "`".repeat(width);
  const line = text.replace(/[\r\n]+/gu, " ");
  const pad = line.startsWith("`") || line.endsWith("`") ? " " : "";
  return fence + pad + line + pad + fence;
}

function insideDetails(text: string): string {
  return text.replace(/<\/?details(?=[\s>])[^>]*>/giu,
    tag => tag.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
}

export type TurnSource = {
  instruction: (text: string) => void;
  progress: (text: string) => void;
  tool: (description: ToolDescription, outcome: Outcome, exit: number | null) => void;
  uncertainCall: (title: string, warning: string) => void;
  finish: (text: string) => void;
};

export function turnSource(
  row: HTMLElement, prompt: string, files: Picked[], quotes: string[], instructions?: string,
): TurnSource {
  const parts = [clean(prompt)];
  if (instructions) parts.push("Project instructions " + code(instructions));
  for (const quote of quotes) parts.push(clean(quote).replace(/^/gmu, "> "));
  if (files.length) {
    const names = files.map(file => "- " + code(file.name));
    parts.push("User context", "Attachments:\n" + names.join("\n"));
  }
  let updates: string[] = [];
  const record: TurnText = { segments: [{ question: parts.join("\n\n"), updates }], result: "" };
  records.set(row, record);
  return {
    instruction(text) {
      updates = [];
      record.segments.push({ question: clean(text), updates });
    },
    progress(text) { updates.push(insideDetails(clean(text))); },
    tool({ request, tool, target, scope }, outcome, exit) {
      // Markdown consumes a doubled backslash outside code, making a literal
      // escape look like the display label for a different MCP tool.
      const name = request.kind === "mcp" ? code(tool) : tool;
      const action = name === "Shell" ? "Ran" : name;
      const label = outcome === "completed" ? action : (outcome === "declined" ? "Declined " : "Failed ") + name;
      const status = exit !== null && exit !== 0 ? " (exit code " + exit.toString() + ")" : "";
      const location = scope ? " in " + code(scope.path) : "";
      updates.push("- " + label + " " + insideDetails(code(target) + location) + status);
    },
    uncertainCall(title, warning) {
      updates.push(code(title) + ". " + warning);
    },
    finish(text) { record.result = clean(text); },
  };
}

export function conversationMarkdown(title: string, body: HTMLElement): string {
  const heading = title.replace(/\s+/gu, " ").trim().replaceAll("#", "\\#");
  const parts = ["# " + (heading || "Conversation")];
  for (const row of body.children) {
    const entry = records.get(row);
    if (!entry) continue;
    for (const { question, updates } of entry.segments) {
      parts.push(question);
      const count = updates.length;
      if (count) {
        const summary = count.toString() + (count === 1 ? " previous message" : " previous messages");
        parts.push("<details><summary>" + summary + "</summary>\n\n" + updates.join("\n\n") + "\n</details>");
      }
    }
    if (entry.result) parts.push(entry.result);
  }
  return parts.join("\n\n").trimEnd() + "\n";
}
