// Scope: Safe Markdown AST-to-DOM rendering, read-only task items, tables, and fenced code blocks with snapshot actions.
// Excludes: External HTTP/HTTPS link validation and browser opening (shell/web-links.ts), file snapshot storage (files/file-snapshot.ts), and clipboard execution (shell/clipboard.ts).

import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import type { Code, Definition, ListItem, RootContent, Table } from "mdast";
import { codeContent, codeLanguage } from "./code-highlight";
import { openFileButton } from "../files/file-snapshot";
import { copyButton, type CopyText } from "../shell/clipboard";
import { webLink } from "../shell/web-links";
import { saveTextButton } from "../shell/text-save-actions";
import { codeReading, finishCodeReading, recordCodePane, type CodeOrigin, type StreamingMarkdown } from "./code-reading";

type Context = { source: string; live: boolean; links: boolean; codeViews: boolean; codeSaves: boolean; codeActions: boolean; definitions: Map<string, Definition> };

// Bound the padded output, not just input cells: one wide row can otherwise
// multiply thousands of short rows. Serialization happens only on activation.
function tableMarkdown(node: Table, context: Context): CopyText {
  const limit = 1024 * 1024;
  const tooLarge = { unavailable: "Table not copied: exceeds 1 MiB of Markdown." };
  const tooMany = { unavailable: "Table not copied: exceeds 10,000 cells after padding." };
  if (node.children.length > 10_000) return tooMany;
  let columns = 0;
  for (const row of node.children) columns = Math.max(columns, row.children.length);
  if (node.children.length * columns > 10_000) return tooMany;
  const parts: string[] = [];
  const references = new Map<string, string>();
  let bytes = 0;
  const entities: Record<string, string> = { "&": "&#38;", "<": "&#60;", ">": "&#62;", '"': "&#34;", "\\": "&#92;", "\r": "&#13;", "\n": "&#10;" };
  function put(value: string, escape = false) {
    if (value.length > limit - bytes) return false;
    let size = 0;
    for (const character of value) {
      const point = character.codePointAt(0) ?? 0;
      size += escape && entities[character] ? entities[character].length
        : point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
      if (size > limit - bytes) return false;
    }
    bytes += size;
    parts.push(escape ? value.replace(/[&<>"\\\r\n]/gu, character => entities[character] ?? character) : value);
    return true;
  }
  for (const [index, row] of node.children.entries()) {
    if (index && !put("\n")) return tooLarge;
    for (let column = 0; column < columns; column++) {
      if (!put("| ")) return tooLarge;
      const cell = row.children[column];
      const first = cell?.children[0]?.position?.start.offset;
      const last = cell?.children.at(-1)?.position?.end.offset;
      if (cell && first !== undefined && last !== undefined) {
        // Check before slicing or walking a potentially huge inline subtree.
        if (last - first > limit - bytes || !put(context.source.slice(first, last))) return tooLarge;
        const pending: RootContent[] = [...cell.children];
        while (pending.length) {
          const child = pending.pop();
          if (!child) break;
          if (child.type === "linkReference" || child.type === "imageReference") {
            const id = child.identifier.toLowerCase();
            if (!references.has(id)) {
              const start = child.position?.start.offset, end = child.position?.end.offset;
              if (start === undefined || end === undefined) return { unavailable: "Table not copied: original reference source is unavailable." };
              const raw = context.source.slice(start, end);
              let opening = child.type === "imageReference" ? 1 : 0;
              if (child.referenceType === "full") {
                for (let offset = 0; offset < raw.length; offset++) {
                  if (raw[offset] === "\\") offset++;
                  else if (raw[offset] === "[") opening = offset;
                }
              }
              const closing = raw.length - (child.referenceType === "collapsed" ? 3 : 1);
              // Keep source spelling: normalized identifiers can grow beyond
              // Markdown's label limit, and decoded labels lose escapes.
              references.set(id, raw.slice(opening + 1, closing));
            }
          }
          if ("children" in child) for (const descendant of child.children) pending.push(descendant);
        }
      }
      if (!put(" ")) return tooLarge;
    }
    if (!put("|")) return tooLarge;
    if (index === 0) {
      if (!put("\n")) return tooLarge;
      for (let column = 0; column < columns; column++) {
        const align = node.align?.[column];
        if (!put(align === "left" ? "| :--- " : align === "right" ? "| ---: " : align === "center" ? "| :---: " : "| --- ")) return tooLarge;
      }
      if (!put("|")) return tooLarge;
    }
  }
  for (const [id, label] of references) {
    const definition = context.definitions.get(id);
    if (!definition) continue;
    if (!put("\n\n[") || !put(label) || !put("]: <") || !put(definition.url, true) || !put(">")) return tooLarge;
    if (definition.title !== null && definition.title !== undefined) {
      if (!put(' "') || !put(definition.title, true) || !put('"')) return tooLarge;
    }
  }
  return parts.join("");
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
  const format = codeLanguage(language);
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
  if (context.live) return wrapper;
  const box = document.createElement("div");
  box.className = "markdown-table";
  const toolbar = document.createElement("div");
  toolbar.className = "table-actions";
  const copy = copyButton(() => {
    if (!copy.isConnected || copy.closest("[hidden], [inert]") || !copy.checkVisibility({ checkVisibilityCSS: true })) return;
    return tableMarkdown(node, context);
  }, "Copy table as Markdown");
  const label = document.createElement("span");
  label.className = "table-copy-label";
  label.textContent = "Copy table as Markdown";
  copy.append(label);
  toolbar.append(copy);
  box.append(toolbar, wrapper);
  return box;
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
        const url = node.type === "link" ? node.url : context.definitions.get(node.identifier.toLowerCase())?.url;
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

function definitions(nodes: RootContent[], result = new Map<string, Definition>()) {
  for (const node of nodes) {
    if (node.type === "definition") {
      const id = node.identifier.toLowerCase();
      if (!result.has(id)) result.set(id, node);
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
