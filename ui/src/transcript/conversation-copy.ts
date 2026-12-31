// Scope: Per-turn public text registry, single-turn and full-conversation Markdown export, and loaded-message search excerpts.
// Excludes: Rendered Markdown DOM construction (markdown.ts), clipboard/save execution (shell/clipboard.ts, shell/save-text.ts), and chat search modal UI (chats/chat-search.ts).

import type { Picked } from "../composer/attachment";
import type { Outcome } from "../protocol";
import type { ToolDescription } from "../turns/tool-description";

// Bind the original public text to each transcript row. A detached chat
// remains copyable, and deleting a chat releases its records with its DOM.
type TurnText = {
  segments: { question: string; context: string[]; updates: string[] }[];
  result: string;
};
const records = new WeakMap<Element, TurnText>();

function clean(text: string): string {
  return text.replace(/\r\n?/gu, "\n").trim();
}

function code(text: string): string {
  let width = 1;
  for (const match of text.matchAll(/`+/gu)) {
    width = Math.max(width, match[0].length + 1);
  }
  const fence = "`".repeat(width);
  const line = text.replace(/[\r\n]+/gu, " ");
  const pad = line.startsWith("`") || line.endsWith("`") ? " " : "";
  return fence + pad + line + pad + fence;
}

function insideDetails(text: string): string {
  return text.replace(
    /<\/?details(?=[\s>])[^>]*>/giu,
    tag => tag.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  );
}

export type TurnSource = {
  instruction: (text: string) => void;
  progress: (text: string) => void;
  tool: (description: ToolDescription, outcome: Outcome) => void;
  uncertainCall: (title: string, warning: string) => void;
  finish: (text: string) => void;
};

export function turnSource(
  row: HTMLElement,
  prompt: string,
  files: Picked[],
  quotes: string[],
  instructions?: string,
): TurnSource {
  const parts: string[] = [];
  if (instructions) parts.push("Project instructions " + code(instructions));
  for (const quote of quotes) {
    parts.push(clean(quote).replace(/^/gmu, "> "));
  }
  if (files.length) {
    const names = files.map(file => "- " + code(file.name));
    parts.push("User context", "Attachments:\n" + names.join("\n"));
  }
  let updates: string[] = [];
  const record: TurnText = {
    segments: [{ question: clean(prompt), context: parts, updates }],
    result: "",
  };
  records.set(row, record);
  return {
    instruction(text) {
      updates = [];
      record.segments.push({ question: clean(text), context: [], updates });
    },
    progress(text) {
      updates.push(insideDetails(clean(text)));
    },
    tool({ tool, permissions }, outcome) {
      const prefix = outcome === "completed" ? "" : outcome === "declined" ? "Declined " : "Failed ";
      const label = prefix + code(tool);
      const targets = permissions.map(({ request }) => code(request.target)).join(", ");
      updates.push("- " + label + insideDetails(targets ? " " + targets : ""));
    },
    uncertainCall(title, warning) {
      updates.push(code(title) + ". " + warning);
    },
    finish(text) {
      record.result = clean(text);
    },
  };
}

// Copy one recorded turn, without a heading. Unknown rows have no public source.
export function turnMarkdown(row: Element): string {
  const entry = records.get(row);
  if (!entry) return "";
  const parts: string[] = [];
  for (const { question, context, updates } of entry.segments) {
    parts.push([question, ...context].join("\n\n"));
    const count = updates.length;
    if (count) {
      const summary = count.toString() + (count === 1 ? " previous message" : " previous messages");
      parts.push("<details><summary>" + summary + "</summary>\n\n" + updates.join("\n\n") + "\n</details>");
    }
  }
  if (entry.result) parts.push(entry.result);
  return parts.join("\n\n").trimEnd() + "\n";
}

// Read recorded sent messages and the completed reply at display time. Progress,
// tools and supplied context are excluded. Unknown rows have no public source.
export function turnMessages(row: Element): { readonly prompts: readonly string[]; readonly reply: string } | undefined {
  const entry = records.get(row);
  if (!entry) return undefined;
  return {
    prompts: entry.segments.map(segment => segment.question),
    reply: entry.result,
  };
}

// Search only submitted words and finished replies in currently loaded rows.
// Progress, tool summaries and attachment contents are not message matches.
// One excerpt per turn; ordinals count all recorded turns, not just matches.
export function conversationMatches(body: HTMLElement, query: string): { row: Element; turn: number; excerpt: string }[] {
  const needle = query.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
  if (!needle) return [];
  const matches: { row: Element; turn: number; excerpt: string }[] = [];
  let turn = 0;
  for (const row of body.children) {
    const entry = records.get(row);
    if (!entry) continue;
    turn++;
    for (const message of [...entry.segments.map(segment => segment.question), entry.result]) {
      const text = message.replace(/\s+/gu, " ");
      const index = text.toLocaleLowerCase().indexOf(needle);
      if (index < 0) continue;
      const start = Math.max(0, index - 48);
      const end = Math.min(text.length, start + 200);
      const excerpt = (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
      matches.push({ row, turn, excerpt });
      break;
    }
  }
  return matches;
}

export function conversationMarkdown(title: string, body: HTMLElement): string {
  const heading = title.replace(/\s+/gu, " ").trim().replaceAll("#", "\\#");
  const parts = ["# " + (heading || "Conversation")];
  for (const row of body.children) {
    const text = turnMarkdown(row);
    if (text) parts.push(text.trimEnd());
  }
  return parts.join("\n\n").trimEnd() + "\n";
}
