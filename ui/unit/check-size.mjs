import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../src/", import.meta.url));
// Rust generates protocol.ts. All handwritten modules share this limit.
const limit = 300;

for (const file of await readdir(root, { recursive: true })) {
  if (!file.endsWith(".ts") || file === "protocol.ts") continue;
  const source = await readFile(join(root, file), "utf8");
  const lines = source.trimEnd().split("\n").length;
  if (lines > limit) {
    console.error(`${file} has ${lines} lines (limit ${limit}). Extract a responsibility before adding more.`);
    process.exitCode = 1;
  }
}
