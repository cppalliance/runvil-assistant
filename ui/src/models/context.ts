// Scope: Context-window token usage snapshot decoding and the #context gauge meter.
// Excludes: Active-chat model matching (model-controls.ts) and turn reply tracking (turns/pending-turn.ts, turns/turn-controller.ts).
import type { Reply } from "../protocol";

export type Usage = { model: string; used: number; limit: number };

export function reportedUsage(model: string, report: Pick<Reply, "tokens" | "window">): Usage | undefined {
  if (report.tokens === null || report.window === null) return undefined;
  return { model, used: report.tokens, limit: report.window };
}

const thousands = (tokens: number) => Math.round(tokens / 1000).toLocaleString() + "k";

export function contextMeter(element: HTMLElement): (usage?: Usage) => void {
  const gauge = element.querySelector(".gauge");
  const arc = element.querySelector("circle:last-child");
  const status = element.querySelector(".usage");
  const counts = element.querySelector(".counts");
  if (!gauge || !arc || !status || !counts) throw new Error("Missing context meter");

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

  return usage => {
    if (displayed === usage) return;
    displayed = usage;
    element.hidden = !usage;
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
}
