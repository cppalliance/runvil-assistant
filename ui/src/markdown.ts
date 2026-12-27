import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import type { RootContent, Table } from "mdast";
import { snippet } from "./snippet";

// Only construct known, inert elements. Neither URLs nor HTML from Markdown
// become browser resources, navigation targets or executable markup.
function table(node: Table) {
  const wrapper = document.createElement("div");
  wrapper.className = "table-scroll";
  const result = document.createElement("table");
  const head = result.createTHead();
  const body = result.createTBody();
  for (const [index, row] of node.children.entries()) {
    const tr = (index === 0 ? head : body).insertRow();
    for (const cell of row.children) {
      const td = document.createElement(index === 0 ? "th" : "td");
      children(td, cell.children);
      tr.append(td);
    }
  }
  wrapper.append(result);
  return wrapper;
}

function children(container: HTMLElement | DocumentFragment, nodes: RootContent[]) {
  for (const node of nodes) {
    switch (node.type) {
      case "text":
      case "html":
      case "yaml":
        container.append(node.value);
        break;
      case "break":
        container.append(document.createElement("br"));
        break;
      case "thematicBreak":
        container.append(document.createElement("hr"));
        break;
      case "inlineCode": {
        const code = document.createElement("code");
        code.textContent = node.value;
        container.append(code);
        break;
      }
      case "code":
        container.append(snippet(node.value, node.lang));
        break;
      case "table":
        container.append(table(node));
        break;
      case "list": {
        const list = document.createElement(node.ordered ? "ol" : "ul");
        if (list instanceof HTMLOListElement && node.start != null) list.start = node.start;
        children(list, node.children);
        container.append(list);
        break;
      }
      case "image":
      case "imageReference":
        container.append(node.alt ?? "");
        break;
      case "definition":
      case "footnoteReference":
        break;
      case "link":
      case "linkReference":
      case "tableRow":
      case "tableCell":
      case "footnoteDefinition":
        children(container, node.children);
        if (node.type === "link" && /^https?:\/\//i.test(node.url)) {
          container.append(" (" + node.url + ")");
        }
        break;
      case "paragraph":
      case "blockquote":
      case "heading":
      case "delete":
      case "listItem":
      case "strong":
      case "emphasis": {
        const tag = {
          paragraph: "p", blockquote: "blockquote", heading: "h2", delete: "del",
          listItem: "li", strong: "strong", emphasis: "em",
        }[node.type];
        const element = document.createElement(node.type === "heading"
          ? "h" + Math.min(6, node.depth + 1).toString() : tag);
        children(element, node.children);
        container.append(element);
        break;
      }
    }
  }
}

// False means the source is displayed literally.
export function renderMarkdown(element: HTMLElement, source: string): boolean {
  try {
    const tree = fromMarkdown(source, {
      extensions: [gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    });
    const content = document.createDocumentFragment();
    children(content, tree.children);
    element.replaceChildren(content);
    element.classList.add("formatted");
    return true;
  } catch {
    // Fail open to literal text if an excessively deep tree cannot render.
    element.classList.remove("formatted");
    element.textContent = source;
    return false;
  }
}
