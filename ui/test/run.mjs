// A named run includes the same short launch check as push CI.
// No arguments runs every desktop scenario, including newly added files.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const suites = new Map(readdirSync(root).filter(name => name.endsWith(".test.mjs"))
  .map(name => [name.slice(0, -".test.mjs".length), join(root, name)]));
const requested = process.argv.slice(2);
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
