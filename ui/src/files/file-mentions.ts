// Scope: Composer @ filename autocomplete menu integration and undo-safe /project/... mention insertion.
// Excludes: Generic composer trigger popover mechanics (composer/composer-menu.ts), filename search transport (file-search.ts), and inline textarea highlights (composer/draft-mentions.ts).
import { composerMenu } from "../composer/composer-menu";
import type { FileSearch } from "./file-search";
import { fitsPrompt } from "../composer/follow-ups";
import { isProjectPath, projectReference } from "./project-reference";

export type AddReferencesResult = { kind: "added" } | { kind: "blocked"; message: string };

// One atomic replacement, including on clients using setRangeText. Native
// insertText preserves one-step Undo in WebView2; the fallback promises no
// native undo history. Refusal never restores over a newer draft or caret.
export function insertProjectMentions(
  prompt: HTMLTextAreaElement,
  paths: readonly string[],
  context: { current(): boolean; reveal(): void },
): AddReferencesResult {
  const blocked = (message: string): AddReferencesResult => ({ kind: "blocked", message });
  if (!paths.length || paths.some(path => !isProjectPath(path))) {
    return blocked("Select files with valid /project/ paths.");
  }
  const { value, selectionStart: start, selectionEnd: end, selectionDirection: direction } = prompt;
  const fresh = () => context.current() && prompt.value === value
    && prompt.selectionStart === start && prompt.selectionEnd === end && prompt.selectionDirection === direction;
  const editable = () => prompt.isConnected && !prompt.readOnly && !prompt.disabled && !prompt.closest(":disabled");
  if (!fresh() || !editable()) return blocked("This draft isn't editable. Try again when it is available.");
  const before = /\S/u.test(value.charAt(start - 1)) ? " " : "";
  const after = /\s/u.test(value.charAt(end)) ? "" : " ";
  const text = before + [...new Set(paths)].map(path => projectReference(path).markdown).join(" ") + after;
  const next = value.slice(0, start) + text + value.slice(end);
  if (!fitsPrompt(next)) {
    return blocked("These references would make the message larger than 64 KB. Shorten the draft or select fewer files.");
  }
  context.reveal();
  const usable = () => editable() && prompt.checkVisibility({ visibilityProperty: true }) && !prompt.closest("[inert]");
  if (!fresh() || !usable()) return blocked("The draft is unavailable or changed. Try adding the files again.");
  prompt.focus({ preventScroll: true });
  if (!fresh() || !usable() || document.activeElement !== prompt) {
    return blocked("The draft is unavailable or changed. Try adding the files again.");
  }
  let inserted = false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Keep the replacement in WebView2's native undo history.
    inserted = document.execCommand("insertText", false, text);
  } catch {
    // Unsupported native editing may still permit the single range edit below.
  }
  if (inserted) return prompt.value === next ? { kind: "added" } : blocked("The draft changed. Review it before trying again.");
  if (!fresh() || !usable() || document.activeElement !== prompt) {
    return blocked("The draft changed. Review it before trying again.");
  }
  prompt.setRangeText(text, start, end, "end");
  prompt.dispatchEvent(new Event("input", { bubbles: true }));
  return { kind: "added" };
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
  button.ariaLabel = path;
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
