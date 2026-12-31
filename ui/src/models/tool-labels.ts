// Scope: Display-safe escaping of invisible format characters, backslashes, and repeated spaces in tool or server identifiers.
// Excludes: Per-turn MCP and plugin selection state and command dispatch identifiers (mcp.ts, plugin-picker.ts).

function escapeUnits(text: string): string {
  // JSON represents supplementary characters with two UTF-16 escapes.
  return text
    .split("")
    .map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("");
}

function visibleJson(value: string): string {
  // Quote first so a literal escape stays distinct from an invisible character.
  return JSON.stringify(value).replace(/\p{Cf}/gu, escapeUnits);
}

// Approval details, summaries and Markdown can collapse runs of spaces.
function quotedToolLabel(value: string): string {
  return visibleJson(value).replace(/ {2,}/gu, escapeUnits);
}

// Display only. Keep the original identifier for selection and dispatch.
export function toolLabel(value: string): string {
  if (!/[\p{Cf}\\]| {2}/u.test(value)) return value;
  return quotedToolLabel(value);
}
