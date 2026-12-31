// Scope: Composer @ filename autocomplete menu integration and undo-safe /project/... mention insertion.
// Excludes: Generic composer trigger popover mechanics (composer/composer-menu.ts), filename search transport (file-search.ts), and inline textarea highlights (composer/draft-mentions.ts).
import { composerMenu } from "../composer/composer-menu";
import type { FileSearch } from "./file-search";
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
  prompt: HTMLTextAreaElement,
  menu: HTMLElement,
  template: HTMLTemplateElement,
  currentSearch: () => FileSearch | undefined,
): { dismiss: () => void } {
  const trigger = /(?:^|[\s\p{Ps}])(@(?!\s)([^@\r\n]*))$/u;
  const dismiss = composerMenu(prompt, menu, trigger, (query, show, event) => {
    // Spaces extend a live filename. After Escape only a newly typed @
    // starts another search, so pasting or continuing prose stays literal.
    if (event instanceof InputEvent && event.data?.includes("@")) {
      if (event.inputType === "insertFromPaste") return;
    } else if (!menu.matches(":popover-open")) {
      return;
    }
    const search = currentSearch();
    if (!search) return;
    if (!query) return { matches: [], empty: "Type to search for files" };
    const cancel = search(query, paths => {
      if (paths === undefined) {
        dismiss();
      } else {
        const items = paths?.map(path => suggestion(template, path)) ?? [];
        show(items, paths ? "No results" : "Unable to search files");
      }
    });
    return { matches: [], empty: "Searching files…", cancel };
  });
  return { dismiss };
}
