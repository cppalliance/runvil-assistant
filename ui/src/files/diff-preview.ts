import { parseDiff } from "./unified-diff";

// The viewer keeps the source for Copy and for patches we cannot display.
export function renderDiff(root: HTMLElement, source: string): boolean {
  const files = parseDiff(source);
  if (!files?.length) return false;

  const preview = document.createElement("div");
  preview.className = "diff-preview";
  for (const file of files) {
    const details = document.createElement("details");
    details.open = true;
    const toggle = document.createElement("summary");
    const title = document.createElement("h3");
    title.textContent = file.headers.join("\n");
    toggle.append(title);
    toggle.onclick = event => {
      if (!event.altKey) return;
      event.preventDefault();
      const expand = !details.open;
      for (const item of preview.querySelectorAll("details")) item.open = expand;
    };
    const section = document.createElement("section");
    details.append(toggle, section);
    for (const hunk of file.hunks) {
      const heading = document.createElement("h4");
      heading.textContent = hunk.header;
      section.append(heading);
      for (const line of hunk.lines) {
        const row = document.createElement("p");
        if (line.oldNumber !== null) row.dataset.old = line.oldNumber.toString();
        if (line.newNumber !== null) row.dataset.new = line.newNumber.toString();
        const text = document.createElement(line.text[0] === "+" ? "ins" : line.text[0] === "-" ? "del" : "span");
        text.textContent = line.text;
        row.append(text);
        section.append(row);
      }
    }
    preview.append(details);
  }
  root.classList.remove("formatted");
  root.replaceChildren(preview);
  return true;
}
