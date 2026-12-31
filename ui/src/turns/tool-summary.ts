// Keep one disclosure while successful calls arrive. Names belong to plugins.
export function toolSummary(summary: HTMLElement): (name: string) => void {
  const counts = new Map<string, number>();
  return name => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
    summary.textContent = [...counts].map(([tool, count]) => tool + (count > 1 ? " × " + count.toString() : "")).join(", ");
  };
}
