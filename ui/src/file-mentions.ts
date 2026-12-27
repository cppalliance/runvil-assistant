import { composerMenu } from "./composer-menu";
import type { ShowMatches } from "./composer-menu";
import type { Command } from "./protocol";
import { projectReference } from "./project-reference";

export function insertProjectMention(prompt: HTMLTextAreaElement, path: string): void {
  prompt.focus();
  const { value, selectionStart, selectionEnd } = prompt;
  const before = /\S/u.test(value.charAt(selectionStart - 1)) ? " " : "";
  const after = /\s/u.test(value.charAt(selectionEnd)) ? "" : " ";
  const text = before + projectReference(path).markdown + after;
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Keep the insertion in WebView2's native undo history.
  if (document.execCommand("insertText", false, text)) return;
  prompt.setRangeText(text, selectionStart, selectionEnd, "end");
  prompt.dispatchEvent(new Event("input", { bubbles: true }));
}

function suggestion(template: HTMLTemplateElement, path: string) {
  const node = template.content.cloneNode(true);
  if (!(node instanceof DocumentFragment)) throw new Error("Missing file suggestion");
  const button = node.querySelector("button");
  const label = node.querySelector("span");
  const detail = node.querySelector("small");
  const { name, icon, markdown } = projectReference(path);
  const glyph = node.querySelector(icon);
  if (!button || !label || !detail || !glyph) throw new Error("Missing file suggestion controls");
  button.replaceChildren(glyph, label, detail);
  const relative = path.slice("/project/".length);
  const end = relative.lastIndexOf("/");
  label.textContent = name;
  detail.textContent = relative.slice(0, end + 1).replace(/\/$/, "");
  button.title = relative;
  return { button, replacement: markdown + " " };
}

// Lookups stay on the local socket. Neither a result nor choosing it
// requests a model turn. Only the inserted link becomes part of the draft.
export function fileMentions(
  prompt: HTMLTextAreaElement, menu: HTMLElement, template: HTMLTemplateElement,
  currentProject: () => string | null, send: (command: Command) => boolean,
): { dismiss: () => void; receive: (id: string, paths: string[] | null) => void } {
  let pending: { id: string; show: ShowMatches } | undefined;
  const failure = "Unable to search files";
  const trigger = /(?:^|\s)(@([^\s@]*))$/u;
  const dismiss = composerMenu(prompt, menu, trigger, (query, show) => {
    const project = currentProject();
    if (project === null) return;
    if (!query) return { matches: [], empty: "Type to search for files" };
    if (new TextEncoder().encode(query).length > 256) return { matches: [], empty: failure };
    const delay = window.setTimeout(() => {
      const id = crypto.randomUUID();
      if (send({ kind: "findFiles", id, project, query })) pending = { id, show };
      else show([], failure);
    }, 100);
    const cancel = () => {
      clearTimeout(delay);
      if (!pending) return;
      pending = undefined;
      send({ kind: "cancelFindFiles" });
    };
    return { matches: [], empty: "Searching files…", cancel };
  });
  return {
    dismiss,
    receive(id, paths) {
      if (pending?.id !== id) return;
      const { show } = pending;
      pending = undefined;
      show(paths?.map(path => suggestion(template, path)) ?? [], paths ? "No results" : failure);
    },
  };
}
