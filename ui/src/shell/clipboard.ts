// Scope: Clipboard text writes, status notices, copy buttons, and completed-answer action toolbars.
// Excludes: Image clipboard writes (composer/image-copy.ts), native file exports (save-text.ts), and Markdown serialization.
import type { ToastHandle, Toasts } from "./toasts";
import { openFileButton } from "../files/file-snapshot";

// Copy the original source. Rendered controls and attachments stay out.
const squares = [
  "M5.34 5.29V3.96a2 2 0 0 1 2-2H12a2 2 0 0 1 2 2v4.66a2 2 0 0 1-2 2h-1.34",
  "M4 5.29h4.66a2 2 0 0 1 2 2v4.67a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7.29a2 2 0 0 1 2-2Z",
].join("");
const check = "M4 8.66 7 11.59 12 4.33";

type ClipboardWrite = string | (() => Promise<void>);
const completedAnswers = new WeakMap<Element, { id: string; source: string }>();
let nextAnswer = 0;

async function write(value: ClipboardWrite): Promise<boolean> {
  try {
    if (typeof value === "string") await navigator.clipboard.writeText(value);
    else await value();
    return true;
  } catch {
    return false;
  }
}

export function copyNotice(toasts: Toasts): {
  copy: (value: ClipboardWrite, success: string, failure: string) => Promise<void>;
  clear: () => void;
} {
  let notice: ToastHandle | undefined;
  let generation = 0;
  function clear() {
    generation++;
    notice?.dismiss();
    notice = undefined;
  }
  async function copy(value: ClipboardWrite, success: string, failure: string) {
    clear();
    const request = generation;
    const copied = await write(value);
    if (generation !== request) return;
    const message = copied ? success : failure;
    if (message) notice = toasts.show({ message, tone: copied ? "success" : "error" });
  }
  return { clear, copy };
}

export function chatClipboard(transcript: HTMLElement, toasts: Toasts): {
  lastCode: () => Promise<void>;
  lastAnswer: () => { id: string; run: () => Promise<void> } | undefined;
  markdown: (text: string) => Promise<void>;
  path: (path: string) => Promise<void>;
  url: (url: string) => Promise<void>;
  clear: () => void;
} {
  const { clear, copy } = copyNotice(toasts);
  function latestAnswer() {
    const controls = [...transcript.querySelectorAll(".answer-actions")]
      .reverse()
      .find(node => node.isConnected && completedAnswers.has(node));
    return controls ? completedAnswers.get(controls) : undefined;
  }
  return {
    clear,
    lastAnswer() {
      const answer = latestAnswer();
      if (!answer) return;
      return {
        id: answer.id,
        async run() {
          // A completion or chat switch must not retarget a visible choice.
          if (latestAnswer() !== answer) return;
          await copy(answer.source, "Copied answer to clipboard", "Copy failed");
        },
      };
    },
    async lastCode() {
      // Only completed answers have rendered snippets. Ignore commands,
      // inline code, attachments and previews that may still be incomplete.
      const blocks = transcript.querySelectorAll(".answer .snippet pre code");
      const last = blocks[blocks.length - 1];
      if (last) await copy(last.textContent, "Copied code block to clipboard", "Copy failed");
    },
    markdown: text => copy(
      text,
      "Copied conversation as Markdown",
      "Failed to copy conversation as Markdown",
    ),
    path: path => copy(path, "Copied path", "Copy failed"),
    url: url => copy(url, "Copied link", "Failed to copy link"),
  };
}

export function copyIcon(): { svg: SVGSVGElement; icon: SVGPathElement } {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "path");
  icon.setAttribute("d", squares);
  svg.append(icon);
  return { svg, icon };
}

// Preparation is synchronous so the clipboard write retains user activation.
// Undefined silently cancels; an unavailable result explains a whole-copy refusal.
export type CopyText = string | { unavailable: string } | undefined;

export function copyButton(value: string | (() => CopyText), label: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon copy";
  const { svg, icon } = copyIcon();
  const feedback = document.createElement("span");
  feedback.setAttribute("role", "status");
  button.append(svg, feedback);
  let writing = false;
  let timer: number | undefined;

  function display(state: string) {
    button.title = state || label;
    button.setAttribute("aria-label", button.title);
    button.classList.toggle("feedback", !!state);
    feedback.textContent = state && state !== "Copied" ? state : "";
    icon.setAttribute("d", state === "Copied" ? check : squares);
  }

  async function copy() {
    if (writing) return;
    writing = true;
    try {
      const prepared = typeof value === "string" ? value : value();
      // A stale offer must not cancel an earlier feedback reset either.
      if (prepared === undefined) return;
      clearTimeout(timer);
      if (typeof prepared !== "string") {
        display(prepared.unavailable);
        return;
      }
      display(await write(prepared) ? "Copied" : "Copy failed");
    } catch {
      clearTimeout(timer);
      display("Copy failed");
    } finally {
      writing = false;
    }
    timer = window.setTimeout(() => { display(""); }, 2000);
  }
  button.onclick = () => {
    void copy();
  };
  display("");
  return button;
}

export function answerActions(
  source: string,
  markdown: string,
  options: { completed?: boolean } = {},
): HTMLElement {
  const controls = document.createElement("div");
  controls.className = "answer-actions";
  controls.append(copyButton(source, "Copy"));
  if (options.completed && source) {
    completedAnswers.set(controls, { id: (++nextAnswer).toString(), source });
    const button = openFileButton({ name: "Answer.md", text: source });
    button.classList.add("icon");
    button.title = "View answer in Files";
    button.setAttribute("aria-label", button.title);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M8 3H3v5m9-5h5v5M3 12v5h5m9-5v5h-5");
    svg.append(path);
    button.replaceChildren(svg);
    controls.append(button);
  }
  if (markdown) {
    const label = "Copy turn as Markdown";
    const copy = copyButton(markdown, label);
    copy.classList.add("copy-turn");
    const text = document.createElement("span");
    text.textContent = label;
    copy.insertBefore(text, copy.lastChild);
    controls.append(copy);
  }
  return controls;
}
