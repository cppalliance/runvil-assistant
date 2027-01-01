// Scope: Context usage snapshots, opt-in client display preference, and gauge/tooltip rendering.
// Excludes: Active-chat model matching (model-controls.ts) and turn reply tracking (turns/pending-turn.ts, turns/turn-controller.ts).
import type { Reply } from "../protocol";

export type Usage = { model: string; used: number; limit: number };

export function reportedUsage(model: string, report: Pick<Reply, "tokens" | "window">): Usage | undefined {
  if (report.tokens === null || report.window === null) return undefined;
  return { model, used: report.tokens, limit: report.window };
}

const thousands = (tokens: number) => Math.round(tokens / 1000).toLocaleString() + "k";

// Visibility is a best-effort same-origin preference, independent of host state.
export function contextMeter(element: HTMLElement, visibility: HTMLInputElement): (usage?: Usage) => void {
  const gauge = element.querySelector(".gauge");
  const arc = element.querySelector("circle:last-child");
  const status = element.querySelector(".usage");
  const counts = element.querySelector(".counts");
  if (!gauge || !arc || !status || !counts) throw new Error("Missing context meter");

  visibility.checked = false;
  try {
    visibility.checked = localStorage.getItem("assistant.contextUsage") === "true";
  } catch {
    // Restricted client storage leaves the initial choice off.
  }
  element.hidden = true;
  let displayed: Usage | undefined;
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && element.matches(":hover, :focus-within")) {
      element.classList.add("dismissed");
    }
  });

  const reveal = () => {
    element.classList.remove("dismissed");
  };
  element.addEventListener("pointerenter", reveal);
  element.addEventListener("focusin", reveal);

  const show = (usage?: Usage) => {
    element.hidden = !visibility.checked || !usage;
    if (displayed === usage) return;
    displayed = usage;
    if (!usage) return;
    const used = Math.min(usage.used, usage.limit);
    const portion = (used / usage.limit) * 100;
    const percent = Math.round(portion);
    const value = percent.toLocaleString() + "%";
    gauge.setAttribute("aria-label", "Context usage: " + value);
    arc.setAttribute("stroke-dashoffset", String(100 - portion));
    arc.setAttribute("opacity", used ? "1" : "0");
    status.textContent =
      percent >= 50
        ? value + " full"
        : value + " used (" + (100 - percent).toLocaleString() + "% left)";
    counts.textContent = thousands(used) + " / " + thousands(usage.limit) + " tokens used";
  };
  visibility.onchange = () => {
    try {
      localStorage.setItem("assistant.contextUsage", String(visibility.checked));
    } catch {
      // The current window still applies the choice without persistence.
    }
    show(displayed);
  };
  return show;
}
