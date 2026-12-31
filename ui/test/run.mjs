// Every local run includes the short desktop smoke check.
// No arguments runs every desktop scenario, including newly added files.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const suites = new Map();
const areas = new Map();
for (const entry of readdirSync(root, { recursive: true })) {
  const rel = entry.replaceAll("\\", "/");
  if (!rel.endsWith(".test.mjs") || rel.startsWith("container/") || rel.startsWith("live/")) continue;
  const name = basename(rel, ".test.mjs");
  if (suites.has(name)) throw new Error("Duplicate desktop suite name " + name);
  suites.set(name, join(root, entry));
  const area = dirname(rel);
  if (area !== ".") {
    const group = areas.get(area) ?? [];
    group.push(name);
    areas.set(area, group);
  }
}
const requested = process.argv.slice(2).flatMap(arg => {
  const clean = arg.replace(/\/+$/, "");
  return areas.get(clean) ?? [clean];
});
const names = new Set(["smoke", ...(requested.length ? requested : suites.keys())]);
const paths = Array.from(names, name => {
  const path = suites.get(name);
  if (!path) throw new Error("Unknown desktop suite " + name + ". Choose from " + [...suites.keys()].join(", "));
  return path;
});

console.log("Desktop suites", [...names].join(", "));
// Keep keyboard focus in one real window at a time.
const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...paths], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
