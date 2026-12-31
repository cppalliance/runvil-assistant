// Scope: /project/... path validation, Markdown reference escaping and parsing, WeakMap-backed .file-reference buttons, and sent-prompt reference rendering.
// Excludes: Inline textarea mention highlights (composer/draft-mentions.ts), @ autocomplete menu (file-mentions.ts), and transcript reference context menu (reference-menu.ts).

// Suggestions and sent messages use the same escaping, including literal
// spaces in the path, which ordinary Markdown links cannot represent.
type Reference = { name: string; icon: string; markdown: string };
type Match = Reference & { index: number; labelEnd: number; path: string };

export function projectReference(path: string): Reference {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const source = /\.(rs|[cm]?[jt]sx?|py|rb|go|java|c|cpp|h|hpp|sh)$/iu.test(name);
  const title = name.replaceAll("[", "\\[").replaceAll("]", "\\]").replaceAll("\\](", "\\]\\(");
  const markdown = "[" + title + "](" + path.replaceAll(")", "\\)") + ")";
  return { name, icon: source ? "svg:last-of-type" : "svg:first-of-type", markdown };
}

// Only buttons created for project chats can request a preview. Never
// resolve paths from a title, copied markup or other transcript text.
const references = new WeakMap<HTMLButtonElement, string>();

export function referenceButton(path: string, text = path): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "file-reference";
  button.title = path;
  button.ariaLabel = button.textContent = text;
  button.setAttribute("aria-controls", "file-viewer");
  button.ariaExpanded = "false";
  references.set(button, path);
  return button;
}

export function referencePath(button: HTMLButtonElement): string | undefined {
  return references.get(button);
}

export function disableReferences(root: HTMLElement): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>("button.file-reference")) {
    if (!references.delete(button)) continue;
    button.disabled = true;
    button.ariaExpanded = "false";
  }
}

export function isProjectPath(path: string): boolean {
  return /^\/project\/[^\\:\p{Cc}]+$/u.test(path)
    && !path.split("/").slice(2).some(part => !part || part === "." || part === "..");
}

// The draft and sent prompt must recognize exactly the same paths.
export function* projectReferences(prompt: string): Generator<Match, void> {
  const reference = /(?<![!\\])\[(?:\\.|[^[\]\\\r\n])+\]\((\/project\/(?:\\\)|[^)\\:\p{Cc}])+)\)/gu;
  for (const match of prompt.matchAll(reference)) {
    const href = match[1];
    if (!href) continue;
    const path = href.replaceAll("\\)", ")");
    if (!isProjectPath(path)) continue;
    const { name, icon, markdown } = projectReference(path);
    if (markdown !== match[0]) continue;
    // Exclude the two parentheses and escaped destination from the label.
    const labelEnd = match.index + markdown.length - href.length - 2;
    yield { index: match.index, labelEnd, name, icon, path, markdown };
  }
}

// Keep other Markdown literal. Only the display of the original prompt changes.
export function sentPrompt(prompt: string, inProject = false): HTMLElement {
  const text = document.createElement("span");
  text.className = "prompt-text";
  const template = document.querySelector<HTMLTemplateElement>("#file-match");
  let start = 0;
  for (const { index, name, icon, path, markdown } of projectReferences(prompt)) {
    const label = inProject ? referenceButton(path, name) : document.createElement("span");
    if (!inProject) {
      label.className = "file-reference";
      label.title = path;
      label.ariaLabel = label.textContent = name;
      label.tabIndex = 0;
      label.role = "group";
    }
    const glyph = template?.content.querySelector(icon);
    if (glyph) label.prepend(glyph.cloneNode(true));
    text.append(prompt.slice(start, index), label);
    start = index + markdown.length;
  }
  text.append(prompt.slice(start));
  return text;
}
