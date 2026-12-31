// Scope: Inline @/project/... range highlights, click hit-testing, and screen-reader link targets on the prompt textarea.
// Excludes: Reference syntax parsing (files/project-reference.ts), @ autocomplete menu (files/file-mentions.ts), and file preview tabs (files/file-viewer.ts).
import { projectReferences, referenceButton } from "../files/project-reference";

// WebView2 152+ can style and hit-test ranges inside a native textarea.
// Older versions still let the user type and send the original Markdown.
type ValueRange = AbstractRange & { getClientRects(): DOMRectList; disconnect(): void };
type Editor = HTMLTextAreaElement & { createValueRange?: (start: number, end: number) => ValueRange };
type Mention = { path: string; range: ValueRange; button: HTMLButtonElement };

export function draftMentions(prompt: Editor): {
  owns: (button: HTMLButtonElement) => boolean;
  sync: (current: object | undefined) => void;
} | undefined {
  const create = prompt.createValueRange?.bind(prompt);
  if (!create) return;
  // These are the keyboard and screen reader targets for the highlighted
  // filenames. The native editor still owns typing, selection and clipboard.
  const links = document.createElement("span");
  links.className = "sr-only";
  prompt.before(links);
  let chat: object | undefined;
  let value = "";
  let entries: Mention[] = [];
  let caret: number | undefined;
  prompt.addEventListener("pointerdown", () => {
    caret = prompt.selectionStart === prompt.selectionEnd ? prompt.selectionStart : undefined;
  });
  prompt.addEventListener("click", event => {
    if (event.detail !== 1 || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || caret === undefined
      || prompt.value !== value || prompt.selectionStart !== prompt.selectionEnd) return;
    for (const { range, button } of entries) {
      const offset = prompt.selectionStart;
      if (offset < range.startOffset || offset > range.endOffset) continue;
      if (!Array.from(range.getClientRects()).some(rect => event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom)) continue;
      prompt.setSelectionRange(caret, caret);
      button.click();
      return;
    }
  });

  return {
    owns: (button: HTMLButtonElement) => links.contains(button) && value === prompt.value,
    sync(current: object | undefined) {
      const draft = current ? prompt.value : "";
      if (chat === current && value === draft && entries.every(entry => !entry.range.collapsed)) return;
      caret = undefined;
      CSS.highlights.delete("draft-focus");
      // An earlier mention can move or disappear while a later preview is open.
      // Reuse its button within this chat, in occurrence order for repeated paths.
      const previous = new Map<string, HTMLButtonElement[]>();
      for (const { path, button, range } of entries.reverse()) {
        range.disconnect();
        if (chat !== current) continue;
        const buttons = previous.get(path);
        if (buttons) buttons.push(button);
        else previous.set(path, [button]);
      }
      chat = current;
      value = draft;
      entries = [];
      const marks = new Highlight();
      for (const { path, index, labelEnd } of projectReferences(draft)) {
        const range = create(index, labelEnd);
        marks.add(range);
        const button = previous.get(path)?.pop() ?? referenceButton(path);
        button.role = "link";
        button.onfocus = () => {
          const first = range.getClientRects()[0];
          const box = prompt.getBoundingClientRect();
          if (first && (first.top < box.top || first.bottom > box.bottom)) prompt.scrollTop += first.top - box.top;
          CSS.highlights.set("draft-focus", new Highlight(range));
        };
        button.onblur = () => { CSS.highlights.delete("draft-focus"); };
        entries.push({ path, range, button });
      }
      links.replaceChildren(...entries.map(entry => entry.button));
      if (entries.length) CSS.highlights.set("draft-mentions", marks);
      else CSS.highlights.delete("draft-mentions");
    },
  };
}
