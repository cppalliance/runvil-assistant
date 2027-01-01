// Scope: Bounded inert syntax rendering shared by code blocks and separately displayed code lines.
// Excludes: Markdown parsing, diff interpretation, theme styles, and clipboard or file actions.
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


export type CodeLanguage = Readonly<{ label: string; extension: string }>;

// Extensions have no leading dot. Unknown aliases have no metadata.
export function codeLanguage(alias?: string | null): CodeLanguage | undefined {
  const language = languages.get(alias?.toLowerCase() ?? "");
  return language ? { label: language.label, extension: language.extension } : undefined;
}

type SyntaxText = { text: string; classes: readonly string[] };

function syntaxText(nodes: SyntaxNode[]): SyntaxText[] {
  const result: SyntaxText[] = [];
  function visit(children: SyntaxNode[], inherited: readonly string[]) {
    for (const node of children) {
      if (node.type === "text") result.push({ text: node.value, classes: inherited });
      else if (node.type === "element") {
        const classes = node.properties.className;
        const style = Array.isArray(classes) ? classes.map(name => syntaxClasses.get(name)).find(Boolean) : undefined;
        visit(node.children, style ? [...inherited, style] : inherited);
      } else throw new Error("Unsupported syntax node");
    }
  }
  visit(nodes, []);
  return result;
}

function fragment(tokens: readonly SyntaxText[], start: number, end: number) {
  let offset = 0;
  const result = document.createDocumentFragment();
  for (const token of tokens) {
    if (offset >= end) break;
    const from = Math.max(0, start - offset);
    const to = Math.min(token.text.length, end - offset);
    if (to > from) {
      let parent: HTMLElement | DocumentFragment = result;
      // Recreate approved ancestor styles only for text belonging to this row.
      // Never install tokenizer tags, attributes, URLs or HTML.
      for (const style of token.classes) {
        const span = document.createElement("span");
        span.className = style;
        parent.append(span);
        parent = span;
      }
      parent.append(token.text.slice(from, to));
    }
    offset += token.text.length;
  }
  return result;
}

function render(parts: readonly string[], language?: string | null): DocumentFragment[] {
  const plain = () => parts.map(text => {
    const content = document.createDocumentFragment();
    content.append(text);
    return content;
  });
  const syntax = languages.get(language?.toLowerCase() ?? "");
  const value = parts.join("\n");
  // UTF-16 input budgets, including inserted LF separators; not time guarantees.
  if (!syntax || value.length > 10_000) return plain();
  const lines = value.split("\n");
  if (lines.length > 500 || lines.some(line => line.length > 1_000)) return plain();
  try {
    const tokens = syntaxText(highlighter.highlight(syntax.syntax, value).children);
    if (tokens.map(token => token.text).join("") !== value) return plain();
    let start = 0;
    const contents = parts.map(part => {
      const content = fragment(tokens, start, start + part.length);
      start += part.length + 1;
      if (content.textContent !== part) throw new Error("Syntax text mismatch");
      return content;
    });
    return contents;
  } catch {
    return plain();
  }
}

// Replace only children; exact text survives unknown languages and tokenizer failures.
export function codeContent(target: HTMLElement, text: string, language?: string | null): void {
  target.replaceChildren(...render([text], language));
}

// One fresh fragment per supplied string, with identical text (including CR/LF).
// Inserted LF separators carry tokenizer context but are excluded from fragments.
// Nested tokens are split here; callers never need to split token DOM themselves.
export function codeLines(lines: readonly string[], language?: string | null): readonly DocumentFragment[] {
  return render(lines, language);
}
