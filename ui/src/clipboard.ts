// Both actions copy the source, never a selection assembled from rendered DOM.
const squares = "M5.34 5.29V3.96a2 2 0 0 1 2-2H12a2 2 0 0 1 2 2v4.66a2 2 0 0 1-2 2h-1.34M4 5.29h4.66a2 2 0 0 1 2 2v4.67a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7.29a2 2 0 0 1 2-2Z";
const check = "M4 8.66 7 11.59 12 4.33";

export function copyButton(value: string, label: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon copy";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.append(icon);
  const feedback = document.createElement("span");
  feedback.setAttribute("role", "status");
  button.append(svg, feedback);
  let writing = false;
  let timer: number | undefined;

  function display(state: "Copied" | "Copy failed" | "") {
    button.title = state || label;
    button.setAttribute("aria-label", button.title);
    button.classList.toggle("feedback", !!state);
    feedback.textContent = state === "Copy failed" ? state : "";
    icon.setAttribute("d", state === "Copied" ? check : squares);
  }

  async function copy() {
    if (writing) return;
    writing = true;
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(value);
      display("Copied");
    } catch {
      display("Copy failed");
    } finally {
      writing = false;
      timer = window.setTimeout(() => { display(""); }, 2000);
    }
  }
  button.onclick = () => { void copy(); };
  display("");
  return button;
}

export function answerActions(source: string): HTMLElement {
  const controls = document.createElement("div");
  controls.className = "answer-actions";
  controls.append(copyButton(source, "Copy"));
  return controls;
}
