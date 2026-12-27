import type { Event } from "./protocol";
import { toolLabel } from "./tool-labels";

export type Review = Extract<Event, { kind: "mcp" | "review" | "read" | "listDir" | "glob" | "grep" | "passages" }>;

// Keep the same disclosure and focused summary while successful calls arrive.
export function toolSummary(summary: HTMLElement, first: Review): (request: Review) => void {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(icon.namespaceURI, "path");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.classList.add("tool-icon");
  icon.setAttribute("aria-hidden", "true");
  path.setAttribute("d", first.kind === "glob" || first.kind === "grep" || first.kind === "passages"
    ? "M15 8.8a6.2 6.2 0 1 1-12.4 0 6.2 6.2 0 1 1 12.4 0Zm-1.8 4.4 4.3 4.3"
    : first.kind === "listDir"
    ? "M2 5a2 2 0 0 1 2-2h3l3 3h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 8h16"
    : first.kind === "read"
    ? "M6 2h6l4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 2v5h5M7 10h6M7 13h4"
    : "M4.5 3.5h11A2.5 2.5 0 0 1 18 6v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 2 14V6a2.5 2.5 0 0 1 2.5-2.5ZM5.5 7l3 3-3 3m5 0h4");
  icon.append(path);
  const label = document.createTextNode("");
  summary.append(icon, label);
  const paths = new Set<string>();
  const counts = new Map<Exclude<Review["kind"], "grep" | "passages" | "mcp">, number>();
  // A turn connects to at most one MCP server.
  let integration = "";
  let calls = 0;

  return request => {
    if (request.kind === "mcp") {
      const server = toolLabel(request.server);
      if (!calls) {
        integration = "Used " + server + " integration";
        icon.setAttribute("viewBox", "0 0 16 16");
        path.setAttribute("stroke", "none");
        path.setAttribute("fill", "currentColor");
        path.setAttribute("fill-rule", "evenodd");
        path.setAttribute("d", "M11.3375 1.975c1.4875 0 2.6875 1.2 2.6875 2.6875 0 1.4875-1.2 2.7-2.6875 2.7-0.5625 0-1.075-0.175-1.5-0.4625l-2.9375 2.9375c0.2875 0.425 0.4625 0.9375 0.4625 1.4875 0 1.4875-1.2125 2.7-2.7 2.7-1.4875 0-2.6875-1.2125-2.6875-2.7 0-1.475 1.2-2.6875 2.6875-2.6875 0.5625 0 1.075 0.175 1.5 0.4625l2.9375-2.9375c-0.2875-0.425-0.4625-0.9375-0.4625-1.5 0-1.4875 1.2125-2.6875 2.7-2.6875zM4.6625 9.6875c-0.9 0-1.6375 0.7375-1.6375 1.6375 0 0.9125 0.7375 1.65 1.6375 1.65 0.9125 0 1.65-0.7375 1.65-1.65 0-0.9-0.7375-1.6375-1.65-1.6375zM11.3375 3.025c-0.9125 0-1.65 0.7375-1.65 1.6375 0 0.9125 0.7375 1.65 1.65 1.65 0.9 0 1.6375-0.7375 1.6375-1.65 0-0.9-0.7375-1.6375-1.6375-1.6375zM11.3375 8.6375c1.4875 0 2.6875 1.2125 2.6875 2.6875 0 1.4875-1.2 2.7-2.6875 2.7-1.4875 0-2.7-1.2125-2.7-2.7 0-1.475 1.2125-2.6875 2.7-2.6875zM11.3375 9.6875c-0.9125 0-1.65 0.7375-1.65 1.6375 0 0.9125 0.7375 1.65 1.65 1.65 0.9 0 1.6375-0.7375 1.6375-1.65 0-0.9-0.7375-1.6375-1.6375-1.6375zM4.6625 1.975c1.4875 0 2.7 1.2 2.7 2.6875 0 1.4875-1.2125 2.7-2.7 2.7-1.4875 0-2.6875-1.2125-2.6875-2.7 0-1.4875 1.2-2.6875 2.6875-2.6875zM4.6625 3.025c-0.9 0-1.6375 0.7375-1.6375 1.6375 0 0.9125 0.7375 1.65 1.6375 1.65 0.9125 0 1.65-0.7375 1.65-1.65 0-0.9-0.7375-1.6375-1.65-1.6375z");
      }
      calls++;
      summary.ariaDescription = summary.title = server + " · " + calls.toString()
        + (calls === 1 ? " MCP call" : " MCP calls");
    } else {
      if (request.kind === "read") paths.add(request.path);
      const category = request.kind === "grep" || request.kind === "passages" ? "glob" : request.kind;
      counts.set(category, category === "read" ? paths.size : (counts.get(category) ?? 0) + 1);
    }
    const parts = integration ? [integration] : [];
    const order = integration ? ["read", "glob", "listDir", "review"] as const : counts.keys();
    for (const kind of order) {
      const total = counts.get(kind);
      if (!total) continue;
      const count = total.toString();
      let text: string;
      switch (kind) {
        case "read": text = total === 1 ? "Read a file" : "Read " + count + " files"; break;
        case "listDir": text = total === 1 ? "Listed files" : "Listed files " + count + " times"; break;
        case "glob": text = total === 1 ? "Searched files" : "Searched files " + count + " times"; break;
        case "review": text = total === 1 ? "Ran a command" : "Ran " + count + " commands"; break;
      }
      parts.push(parts.length ? text.toLowerCase() : text);
    }
    label.textContent = parts.join(", ");
  };
}
