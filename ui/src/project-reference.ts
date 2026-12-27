// Suggestions and sent messages use the same escaping, including literal
// spaces in the path, which ordinary Markdown links cannot represent.
export function projectReference(path: string): { name: string; icon: string; markdown: string } {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const source = /\.(rs|[cm]?[jt]sx?|py|rb|go|java|c|cpp|h|hpp|sh)$/iu.test(name);
  const title = name.replaceAll("[", "\\[").replaceAll("]", "\\]").replaceAll("\\](", "\\]\\(");
  const markdown = "[" + title + "](" + path.replaceAll(")", "\\)") + ")";
  return { name, icon: source ? "svg:last-of-type" : "svg:first-of-type", markdown };
}

// Keep other Markdown literal. A reference is a label, never a link or
// a request for the file. Only the display of the original prompt changes.
export function sentPrompt(prompt: string): HTMLElement {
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
    const label = document.createElement("span");
    label.className = "file-reference";
    label.tabIndex = 0;
    label.role = "group";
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
