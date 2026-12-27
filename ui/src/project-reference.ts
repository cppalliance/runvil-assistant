// Suggestions and sent messages use the same escaping, including literal
// spaces in the path, which ordinary Markdown links cannot represent.
export function projectReference(path: string): { name: string; icon: string; markdown: string } {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const source = /\.(rs|[cm]?[jt]sx?|py|rb|go|java|c|cpp|h|hpp|sh)$/iu.test(name);
  const title = name.replaceAll("[", "\\[").replaceAll("]", "\\]").replaceAll("\\](", "\\]\\(");
  const markdown = "[" + title + "](" + path.replaceAll(")", "\\)") + ")";
  return { name, icon: source ? "svg:last-of-type" : "svg:first-of-type", markdown };
}

// Only buttons created for project chats can request a preview. Never
// resolve paths from a title, copied markup or other transcript text.
const references = new WeakMap<HTMLButtonElement, string>();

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

// Keep other Markdown literal. Only the display of the original prompt changes.
export function sentPrompt(prompt: string, inProject = false): HTMLElement {
  const text = document.createElement("span");
  text.className = "prompt-text";
  const template = document.querySelector<HTMLTemplateElement>("#file-match");
  const reference = /(?<![!\\])\[(?:\\.|[^[\]\\\r\n])+\]\((\/project\/(?:\\\)|[^)\\:\p{Cc}])+)\)/gu;
  let start = 0;
  for (const match of prompt.matchAll(reference)) {
    const path = match[1]?.replaceAll("\\)", ")");
    if (!path || path.split("/").slice(2).some(part => !part || part === "." || part === "..")) continue;
    const { name, icon, markdown } = projectReference(path);
    if (markdown !== match[0]) continue;
    const label = document.createElement(inProject ? "button" : "span");
    label.className = "file-reference";
    if (label instanceof HTMLButtonElement) {
      label.type = "button";
      label.setAttribute("aria-controls", "file-viewer");
      label.ariaExpanded = "false";
      references.set(label, path);
    } else {
      label.tabIndex = 0;
      label.role = "group";
    }
    label.ariaLabel = name;
    label.title = path;
    const glyph = template?.content.querySelector(icon);
    if (glyph) label.append(glyph.cloneNode(true));
    label.append(name);
    text.append(prompt.slice(start, match.index), label);
    start = match.index + match[0].length;
  }
  text.append(prompt.slice(start));
  return text;
}
