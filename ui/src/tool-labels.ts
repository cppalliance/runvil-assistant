function escapeUnits(text: string): string {
  // JSON represents supplementary characters with two UTF-16 escapes.
  return text.split("").map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")).join("");
}

export function visibleJson(value: string | readonly string[]): string {
  // Quote first so a literal escape stays distinct from an invisible character.
  return JSON.stringify(value).replace(/\p{Cf}/gu, escapeUnits);
}

// Approval details, summaries and Markdown can collapse runs of spaces.
// This is a display label only. Use the original path for all file actions.
export function toolPathLabel(path: string): string {
  if (!/[\p{Cf}\\]| {2}/u.test(path)) return path;
  return visibleJson(path).replace(/ {2,}/gu, escapeUnits);
}
