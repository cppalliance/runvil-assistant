// Scope: Safe Markdown AST-to-DOM rendering, read-only task items, tables, and fenced code blocks with snapshot actions.
// Excludes: External HTTP/HTTPS link validation and browser opening (shell/web-links.ts), file snapshot storage (files/file-snapshot.ts), and clipboard execution (shell/clipboard.ts).

import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import type { Code, ListItem, RootContent, Table } from "mdast";
import { createLowlight } from "lowlight";
import type { RootContent as SyntaxNode } from "hast";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import powershell from "highlight.js/lib/languages/powershell";
import { openFileButton } from "../files/file-snapshot";
import { copyButton } from "../shell/clipboard";
import { webLink } from "../shell/web-links";
import { saveTextButton } from "../shell/text-save-actions";
import { codeReading, finishCodeReading, recordCodePane, type CodeOrigin, type StreamingMarkdown } from "./code-reading";

type Context = { source: string; live: boolean; links: boolean; codeViews: boolean; codeSaves: boolean; codeActions: boolean; definitions: Map<string, string> };

const highlighter = createLowlight({ xml, css, javascript, typescript, json, bash, python, rust, sql, yaml, powershell });
const languageGroups: [string[], string, string, string][] = [
  [["html"], "xml", "HTML", "html"], [["xml", "markup"], "xml", "XML", "xml"],
  [["svg"], "xml", "SVG", "svg"], [["css"], "css", "CSS", "css"],
  [["js", "javascript"], "javascript", "JavaScript", "js"],
  [["ts", "typescript"], "typescript", "TypeScript", "ts"],
  [["json"], "json", "JSON", "json"], [["sh", "shell", "bash"], "bash", "Shell", "sh"],
  [["py", "python"], "python", "Python", "py"], [["rs", "rust"], "rust", "Rust", "rs"],
  [["sql"], "sql", "SQL", "sql"], [["yml", "yaml"], "yaml", "YAML", "yaml"],
  [["ps1", "powershell"], "powershell", "PowerShell", "ps1"],
];
const languages = new Map(languageGroups.flatMap(([aliases, syntax, label, extension]) =>
  aliases.map(alias => [alias, { syntax, label, extension }] as const)));
const syntaxClasses = new Map([
  ["hljs-built_in", "syntax-1"], ["hljs-title", "syntax-1"],
  ["hljs-keyword", "syntax-2"], ["hljs-symbol", "syntax-2"], ["hljs-deletion", "syntax-2"],
  ["hljs-string", "syntax-3"], ["hljs-regexp", "syntax-3"], ["hljs-addition", "syntax-3"],
  ["hljs-property", "syntax-4"], ["hljs-variable", "syntax-4"], ["hljs-attr", "syntax-4"],
  ["hljs-attribute", "syntax-4"], ["hljs-selector-tag", "syntax-4"], ["hljs-selector-class", "syntax-4"],
  ["hljs-selector-id", "syntax-4"], ["hljs-tag", "syntax-4"], ["hljs-name", "syntax-4"], ["hljs-type", "syntax-4"],
  ["hljs-link", "syntax-5"], ["hljs-literal", "syntax-5"], ["hljs-number", "syntax-5"],
  ["hljs-comment", "syntax-muted"], ["hljs-meta", "syntax-muted"],
]);

function syntaxNodes(parent: HTMLElement | DocumentFragment, nodes: SyntaxNode[]) {
  for (const node of nodes) {
    if (node.type === "text") parent.append(node.value);
    else if (node.type === "element") {
      // Never use tokenizer-supplied tags, attributes, URLs or HTML.
      const span = document.createElement("span");
      const classes = node.properties.className;
      const style = Array.isArray(classes) ? classes.map(name => syntaxClasses.get(name)).find(Boolean) : undefined;
      if (style) span.className = style;
      syntaxNodes(span, node.children);
      parent.append(span);
    } else throw new Error("Unsupported syntax node");
  }
}

function codeContent(code: HTMLElement, value: string, label?: string | null) {
  code.textContent = value;
  const language = languages.get(label?.toLowerCase() ?? "");
  // These are UTF-16 input budgets, not execution-time guarantees. Large code
  // stays selectable and all actions continue to use the original source.
  if (!language || value.length > 10_000) return;
  const lines = value.split("\n");
  if (lines.length > 500 || lines.some(line => line.length > 1_000)) return;
  try {
    const content = document.createDocumentFragment();
    syntaxNodes(content, highlighter.highlight(language.syntax, value).children);
    if (content.textContent === value) code.replaceChildren(content);
  } catch {
    // Invalid or excessively nested syntax is still readable as literal code.
  }
}

function describe(button: HTMLButtonElement, label: string) {
  button.setAttribute("aria-label", label);
  button.title = label;
}

function action(label: string, path: string, button = document.createElement("button")) {
  button.type = "button";
  button.classList.add("icon");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  button.replaceChildren(svg);
  describe(button, label);
  return button;
}

function snippet(value: string, language?: string | null, options: { viewInFiles?: boolean; save?: boolean; actions: boolean; origin?: CodeOrigin } = { actions: true }): HTMLElement {
  const box = document.createElement("div");
  box.className = "snippet";
  const toolbar = document.createElement("div");
  toolbar.className = "snippet-bar";
  const name = document.createElement("span");
  const format = languages.get(language?.toLowerCase() ?? "");
  name.textContent = format?.label ?? language ?? "";
  const pre = document.createElement("pre");
  pre.tabIndex = 0;
  const code = document.createElement("code");
  // Preview frames keep code plain; tokenize only the authoritative rendering.
  if (options.actions) codeContent(code, value, language);
  else code.textContent = value;
  pre.append(code);
  toolbar.append(name);
  box.append(toolbar, pre);
  if (options.origin) recordCodePane(pre, options.origin);
  if (!options.actions) return box;

  const wrap = action("Enable word wrap", "M3 5h14M3 10h11a3 3 0 0 1 0 6h-4m2-2-2 2 2 2M3 15h3");
  wrap.setAttribute("aria-pressed", "false");
  wrap.onclick = () => {
    const enabled = pre.classList.toggle("wrapped");
    wrap.setAttribute("aria-pressed", String(enabled));
    describe(wrap, enabled ? "Disable word wrap" : "Enable word wrap");
  };

  if (options.viewInFiles && value) {
    const file = { name: language ? "Code (" + language + ")" : "Code block", text: value };
    toolbar.append(action("View code in Files", "M8 3H3v5m9-5h5v5M3 12v5h5m9-5v5h-5", openFileButton(file)));
  }
  if (options.save) {
    const copy = { text: value, suggestedName: "code." + (format?.extension ?? "txt") };
    toolbar.append(action("Save code as a file…", "M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4", saveTextButton(copy)));
  }
  toolbar.append(wrap, copyButton(value, "Copy code"));
  return box;
}

// Only construct known elements. Links opt into explicit native actions;
// Markdown never supplies resource loads, app navigation or executable markup.
function table(node: Table, context: Context) {
  const wrapper = document.createElement("div");
  wrapper.className = "table-scroll";
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role", "region");
  wrapper.setAttribute("aria-label", "Scrollable table");
  const result = document.createElement("table");
  const head = result.createTHead();
  const body = result.createTBody();
  for (const [index, row] of node.children.entries()) {
    const tr = (index === 0 ? head : body).insertRow();
    for (const cell of row.children) {
      const td = document.createElement(index === 0 ? "th" : "td");
      if (index === 0) td.setAttribute("scope", "col");
      children(td, cell.children, context);
      tr.append(td);
    }
  }
  wrapper.append(result);
  return wrapper;
}

function listItem(node: ListItem, context: Context) {
  const item = document.createElement("li");
  const first = node.children[0];
  const offset = first?.position?.start.offset;
  // Inspect original list-paragraph source before decoding escapes/entities.
  // An inline/fenced code node or an escaped marker remains literal text.
  const marker = first?.type === "paragraph" && offset !== undefined
    ? /^\[([ xX])\](?=[\t \r\n]|$)[\t ]*/u.exec(context.source.slice(offset))
    : null;
  if (!marker || first?.type !== "paragraph" || offset === undefined) {
    children(item, node.children, context);
    return item;
  }
  const end = offset + marker[0].length;
  const content = first.children.flatMap(child => {
    const start = child.position?.start.offset;
    const stop = child.position?.end.offset;
    if (start === undefined || stop === undefined || start >= end) return [child];
    if (stop <= end) return [];
    return child.type === "text" ? [{ ...child, value: child.value.slice(end - start) }] : [child];
  });
  item.className = "task-item";
  const layout = document.createElement("div");
  layout.className = "task-layout";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = marker[1]?.toLowerCase() === "x";
  checkbox.disabled = true;
  checkbox.setAttribute("aria-label", "Task status");
  const body = document.createElement("div");
  body.className = "task-content";
  children(body, [{ ...first, children: content }, ...node.children.slice(1)], context);
  layout.append(checkbox, body);
  item.append(layout);
  return item;
}

function openFence(node: Code, source: string) {
  const start = node.position?.start.offset;
  if (start === undefined || node.position?.end.offset !== source.length) return false;
  const raw = source.slice(start), opening = /^(`{3,}|~{3,})/.exec(raw)?.[0];
  if (!opening) return false;
  const newline = raw.lastIndexOf("\n");
  if (newline < 0) return true;
  const prefix = source.slice(source.lastIndexOf("\n", start - 1) + 1, start);
  const quotes = prefix.match(/>/g)?.length ?? 0;
  let closing = raw.slice(newline + 1);
  for (let index = 0; index < quotes; index++) {
    const quote = /^[ \t]*> ?/.exec(closing)?.[0];
    if (!quote) return true;
    closing = closing.slice(quote.length);
  }
  const marker = /^[ \t]*(`{3,}|~{3,})[ \t\r]*$/.exec(closing)?.[1];
  return !marker || marker[0] !== opening[0] || marker.length < opening.length;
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
      case "code": {
        const offset = node.position?.start.offset;
        const origin = offset === undefined ? undefined : {
          offset, value: node.value, language: node.lang ?? null, open: context.live && openFence(node, context.source),
        };
        container.append(snippet(node.value, node.lang, {
          viewInFiles: context.codeViews, save: context.codeSaves, actions: context.codeActions, origin,
        }));
        break;
      }
      case "table":
        container.append(table(node, context));
        break;
      case "list": {
        const list = document.createElement(node.ordered ? "ol" : "ul");
        if (list instanceof HTMLOListElement && node.start != null) {
          list.start = node.start;
        }
        children(list, node.children, context);
        container.append(list);
        break;
      }
      case "listItem":
        container.append(listItem(node, context));
        break;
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
      case "strong":
      case "emphasis": {
        const tag = {
          paragraph: "p",
          blockquote: "blockquote",
          heading: "h2",
          delete: "del",
          strong: "strong",
          emphasis: "em",
        }[node.type];
        const name = node.type === "heading" ? "h" + Math.min(6, node.depth + 1).toString() : tag;
        const element = document.createElement(name);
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
    } else if ("children" in node) {
      definitions(node.children, result);
    }
  }
  return result;
}

type MarkdownOptions = { links?: boolean; codeViews?: boolean; codeSaves?: boolean; codeActions?: boolean };

function render(
  element: HTMLElement,
  source: string,
  options: MarkdownOptions,
  live: boolean,
) {
  try {
    const tree = fromMarkdown(source, {
      extensions: [gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    });
    const content = document.createDocumentFragment();
    children(content, tree.children, {
      source,
      live,
      links: options.links ?? false,
      codeViews: options.codeViews ?? false,
      codeSaves: options.codeSaves ?? false,
      codeActions: options.codeActions ?? true,
      definitions: definitions(tree.children),
    });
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

// False means the source is displayed literally. Authoritative rendering ends
// this answer's live reader and preserves only matching code reading positions.
export function renderMarkdown(element: HTMLElement, source: string, options: MarkdownOptions = {}): boolean {
  return finishCodeReading(element, source, () => render(element, source, options, false));
}

// The preview frame owner resets this fixed answer view on replay and release.
export function streamingMarkdown(element: HTMLElement): StreamingMarkdown {
  return codeReading(element, source => render(element, source, { codeActions: false }, true));
}
