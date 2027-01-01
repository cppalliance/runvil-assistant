// Scope: Unified-diff patch parsing and collapsible diff-preview DOM rendering.
// Excludes: Viewer menu toggling, source fallback, and Markdown rendering (file-options.ts, transcript/markdown.ts).

import { codeLines } from "../transcript/code-highlight";

export type DiffLineLocation = Readonly<{ row: HTMLElement; before: number; after: number | null }>
  | Readonly<{ row: HTMLElement; before: null; after: number }>;
export type DiffFileLocations = Readonly<{
  name: string;
  disclosure: HTMLDetailsElement;
  lines: readonly DiffLineLocation[];
}>;
export type DiffLocations = Readonly<{ files: readonly DiffFileLocations[] }>;
const locations = new WeakMap<Element, DiffLocations>();

// Identity belongs to the rendered child, never to filenames or source equality.
export function diffLocations(root: HTMLElement): DiffLocations | undefined {
  return root.firstElementChild ? locations.get(root.firstElementChild) : undefined;
}

type DiffLine = {
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
};

type DiffHunk = {
  header: string;
  lines: DiffLine[];
};

type DiffFile = {
  name: string;
  added: number;
  deleted: number;
  hunks: DiffHunk[];
};

const maxBytes = 64 * 1024;
const maxLines = 10_000;
const noNewline = "\\ No newline at end of file";
const gitMetadata = /^(?:index [a-f0-9]+\.\.[a-f0-9]+(?: [0-7]{6})?|(?:new file|deleted file|old|new) mode [0-7]{6}|(?:copy|rename) (?:from|to) .+|(?:dis)?similarity index (?:100|\d{1,2})%)$/u;

// Parse the whole patch or leave the source view intact. File names and
// hunk labels are display text only, including any timestamps or tabs.
function parseDiff(source: string): DiffFile[] | undefined {
  if (source.length > maxBytes || source.includes("\0") || new TextEncoder().encode(source).length > maxBytes) return;
  const rows = source.split(/\r?\n/u, maxLines + 2);
  if (rows.at(-1) === "") rows.pop();
  if (rows.length > maxLines) return;
  let index = 0;

  function readHunk(header: string): DiffHunk | undefined {
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:[ \t].*)?$/u.exec(header);
    if (!range) return;
    let old = Number(range[1]);
    let before = Number(range[2] ?? 1);
    let next = Number(range[3]);
    let after = Number(range[4] ?? 1);
    if (
      !Number.isSafeInteger(old + before)
      || !Number.isSafeInteger(next + after)
      || (before && !old)
      || (after && !next)
    ) {
      return;
    }

    // Count body rows before looking for another file. A removed line may
    // itself begin with "--- " and an added line with "+++ ".
    const lines: DiffLine[] = [];
    let changed = false;
    while (before || after) {
      const text = rows[index++];
      if (!text || ![" ", "+", "-"].includes(text.charAt(0))) return;
      const oldNumber = text.startsWith("+") ? null : old++;
      const newNumber = text.startsWith("-") ? null : next++;
      if (oldNumber !== null && --before < 0) return;
      if (newNumber !== null && --after < 0) return;
      if (!text.startsWith(" ")) changed = true;
      lines.push({ text, oldNumber, newNumber });
      if (rows[index] === noNewline) {
        if ((oldNumber !== null && before) || (newNumber !== null && after)) return;
        lines.push({ text: noNewline, oldNumber: null, newNumber: null });
        index++;
      }
    }
    if (changed) return { header, lines };
  }

  const files: DiffFile[] = [];
  while (index < rows.length) {
    if (/^diff --git \S+ .*\S$/u.test(rows[index] ?? "")) {
      index++;
      while (gitMetadata.test(rows[index] ?? "")) index++;
    }
    const before = /^---[ \t]+(\S.*)$/u.exec(rows[index++] ?? "")?.[1];
    const after = /^\+\+\+[ \t]+(\S.*)$/u.exec(rows[index++] ?? "")?.[1];
    if (!before || !after) return;
    const hunks: DiffHunk[] = [];
    while (rows[index]?.startsWith("@@")) {
      const hunk = readHunk(rows[index++] ?? "");
      if (!hunk) return;
      hunks.push(hunk);
    }
    if (!hunks.length) return;
    const lines = hunks.flatMap(hunk => hunk.lines);
    files.push({
      name: /^\/dev\/null(?:\t|$)/u.test(after) ? before : after,
      added: lines.filter(line => line.oldNumber === null && line.newNumber !== null).length,
      deleted: lines.filter(line => line.newNumber === null && line.oldNumber !== null).length,
      hunks,
    });
  }
  return files.length ? files : undefined;
}

// Headers remain display text; this hint never becomes a filesystem path.
function languageHint(name: string): string | undefined {
  const path = name.split("\t", 1)[0] ?? "";
  const unquoted = path.startsWith('"') && path.endsWith('"') ? path.slice(1, -1) : path;
  if (unquoted.includes('"') || unquoted.includes("\\")) return;
  return /\.([a-z0-9]+)$/iu.exec(unquoted)?.[1];
}

function hunkTokens(hunk: DiffHunk, language: string | undefined) {
  const tokens = new Map<DiffLine, DocumentFragment>();
  // Separate versions keep a removed string/comment delimiter from coloring additions.
  for (const side of ["oldNumber", "newNumber"] as const) {
    const rows = hunk.lines.filter(line => line[side] !== null);
    const contents = codeLines(rows.map(line => line.text.slice(1)), language);
    for (const [index, content] of contents.entries()) {
      const line = rows[index];
      if (line) tokens.set(line, content); // Context takes the After version.
    }
  }
  return tokens;
}

// The viewer keeps the source for Copy and for patches we cannot display.
export function renderDiff(root: HTMLElement, source: string): boolean {
  const files = parseDiff(source);
  if (!files?.length) return false;

  const preview = document.createElement("div");
  preview.className = "diff-preview";
  const fileLocations: DiffFileLocations[] = [];
  for (const file of files) {
    const details = document.createElement("details");
    details.open = true;
    const lines: DiffLineLocation[] = [];
    fileLocations.push({ name: file.name, disclosure: details, lines });
    const toggle = document.createElement("summary");
    const title = document.createElement("h3");
    title.textContent = file.name;
    title.title = file.name;
    toggle.setAttribute("aria-label", file.name + ", " + file.added.toString()
      + " added lines, " + file.deleted.toString() + " deleted lines");
    // Generated counts stay outside searchable and selectable patch text.
    const stats = document.createElement("span");
    stats.className = "diff-stats";
    stats.setAttribute("aria-hidden", "true");
    stats.dataset.added = "+" + file.added.toString();
    stats.dataset.deleted = "−" + file.deleted.toString();
    toggle.append(title, stats);
    toggle.onclick = event => {
      if (!event.altKey) return;
      event.preventDefault();
      const expand = !details.open;
      for (const item of preview.querySelectorAll("details")) {
        item.open = expand;
      }
    };
    const section = document.createElement("section");
    details.append(toggle, section);
    for (const hunk of file.hunks) {
      const tokens = hunkTokens(hunk, languageHint(file.name));
      const heading = document.createElement("h4");
      heading.textContent = hunk.header;
      section.append(heading);
      for (const line of hunk.lines) {
        const row = document.createElement("p");
        if (line.oldNumber !== null) row.dataset.old = line.oldNumber.toString();
        if (line.newNumber !== null) row.dataset.new = line.newNumber.toString();
        const tag = line.text[0] === "+" ? "ins" : line.text[0] === "-" ? "del" : "span";
        const text = document.createElement(tag);
        text.textContent = line.text;
        const content = tokens.get(line);
        if (content) text.replaceChildren(line.text.slice(0, 1), content);
        row.append(text);
        section.append(row);
        if (line.oldNumber !== null) lines.push({ row, before: line.oldNumber, after: line.newNumber });
        else if (line.newNumber !== null) lines.push({ row, before: null, after: line.newNumber });
      }
    }
    preview.append(details);
  }
  locations.set(preview, { files: fileLocations });
  root.classList.remove("formatted");
  root.replaceChildren(preview);
  return true;
}
