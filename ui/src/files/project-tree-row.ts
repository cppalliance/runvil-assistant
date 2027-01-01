// Scope: Shared file-tree row markup and file-kind icons for browsing and filtered results.
// Excludes: Tree navigation, directory requests, and viewport lifetime.
function icon(viewBox: string, ...paths: string[]): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  for (const path of paths) {
    const shape = document.createElementNS(ns, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
  }
  return svg;
}

let folderIcon: SVGSVGElement | undefined;
let fileIcon: SVGSVGElement | undefined;

function glyph(directory: boolean, name: string): Node {
  if (directory) {
    folderIcon ??= icon(
      "0 0 12 12",
      "M8.71875 4.715625c0.15-0.159375 0.4125-0.159375 0.5625 0 0.159375 0.159375 0.159375 0.4125 0 0.571875l-2.821875 2.821875c-0.253125 0.253125-0.665625 0.253125-0.91875 0l-2.821875-2.821875c-0.159375-0.159375-0.159375-0.4125 0-0.571875 0.15-0.159375 0.4125-0.159375 0.5625 0l2.71875 2.71875 2.71875-2.71875z",
    );
    return folderIcon.cloneNode(true);
  }
  const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
  const kinds = [
    ["code", /^(ts|tsx|js|jsx|rs|py|go|c|h|cpp|java|html|css|sh)$/u, "M5 4 1 8l4 4m6-8 4 4-4 4M9 2 7 14"],
    ["config", /^(json|yaml|yml|toml|xml|ini|env|gitignore)$/u, "M2 4h12M2 8h12M2 12h12M5 2v4m6 0v4m-6 0v4"],
    ["markdown", /^(md|mdx|markdown)$/u, "M2 12V4l3 4 3-4v8m3-4 2 3 2-3m-2-4v7"],
    ["image", /^(png|jpg|jpeg|gif|svg|webp|ico)$/u, "M1 2h14v12H1zM1 11l4-4 3 3 3-4 4 5M5 4h.01"],
    ["archive", /^(zip|tar|gz|bz2|xz|7z)$/u, "M2 2h12v12H2zM8 2v3m0 2v2m0 2v3M6 5h4"],
  ] as const;
  const match = kinds.find(([, pattern]) => pattern.test(extension));
  if (match) {
    const svg = icon("0 0 16 16", match[2]);
    svg.classList.add("file-kind");
    svg.dataset.kind = match[0];
    return svg;
  }
  fileIcon ??= icon(
    "0 0 16 16",
    "M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z",
    "M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z",
  );
  return fileIcon.cloneNode(true);
}

export function treeItem(path: string, name: string, level: number, directory: boolean, first: boolean): HTMLButtonElement {
  const row = document.createElement("button");
  row.type = "button";
  row.role = "treeitem";
  row.ariaLabel = name;
  row.ariaLevel = String(level);
  row.ariaSelected = "false";
  row.tabIndex = first ? 0 : -1;
  row.title = row.dataset.path = path;
  const label = document.createElement("span");
  label.textContent = name;
  row.append(glyph(directory, name), label);
  return row;
}
