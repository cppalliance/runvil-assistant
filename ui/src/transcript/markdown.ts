import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import type { RootContent, Table } from "mdast";
import { snippet } from "./snippet";
import { webLink } from "../shell/web-links";

type Context = { links: boolean; codeViews: boolean; definitions: Map<string, string> };

// Only construct known elements. Links opt into explicit native actions;
// Markdown never supplies resource loads, app navigation or executable markup.
function table(node: Table, context: Context) {
  const wrapper = document.createElement("div");
  wrapper.className = "table-scroll";
  const result = document.createElement("table");
  const head = result.createTHead();
  const body = result.createTBody();
  for (const [index, row] of node.children.entries()) {
    const tr = (index === 0 ? head : body).insertRow();
    for (const cell of row.children) {
      const td = document.createElement(index === 0 ? "th" : "td");
      children(td, cell.children, context);
      tr.append(td);
    }
  }
  wrapper.append(result);
  return wrapper;
}

function children(container: HTMLElement | DocumentFragment, nodes: RootContent[], context: Context) {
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
        container.append(snippet(node.value, node.lang, { viewInFiles: context.codeViews }));
        break;
      case "table":
        container.append(table(node, context));
        break;
      case "list": {
        const list = document.createElement(node.ordered ? "ol" : "ul");
        if (list instanceof HTMLOListElement && node.start != null) list.start = node.start;
        children(list, node.children, context);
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
      case "linkReference": {
        const url = node.type === "link" ? node.url : context.definitions.get(node.identifier.toLowerCase());
        const button = context.links && url ? webLink(url) : undefined;
        children(button ?? container, node.children, context);
        if (button) container.append(button);
        if (url && /^https?:\/\//iu.test(url)) container.append(" (" + url + ")");
        break;
      }
      case "tableRow":
      case "tableCell":
      case "footnoteDefinition":
        children(container, node.children, context);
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
        children(element, node.children, context);
        container.append(element);
        break;
      }
    }
  }
}

function definitions(nodes: RootContent[], result = new Map<string, string>()) {
  for (const node of nodes) {
    if (node.type === "definition") {
      const id = node.identifier.toLowerCase();
      if (!result.has(id)) result.set(id, node.url);
    } else if ("children" in node) definitions(node.children, result);
  }
  return result;
}

// False means the source is displayed literally.
export function renderMarkdown(element: HTMLElement, source: string, options: { links?: boolean; codeViews?: boolean } = {}): boolean {
  try {
    const tree = fromMarkdown(source, {
      extensions: [gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    });
    const content = document.createDocumentFragment();
    children(content, tree.children, { links: options.links ?? false, codeViews: options.codeViews ?? false, definitions: definitions(tree.children) });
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
