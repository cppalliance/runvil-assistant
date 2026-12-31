import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../src/", import.meta.url));
// Rust generates protocol.ts. Every handwritten TypeScript module must declare
// its exact Scope and Excludes boundary at the top of the file (see src/AGENTS.md).
const scopePattern = /^\/\/ Scope: \S.+\r?\n\/\/ Excludes: \S.+/;

for (const file of await readdir(root, { recursive: true })) {
  const normalized = file.replaceAll("\\", "/");
  if (!normalized.endsWith(".ts") || normalized === "protocol.ts") continue;
  const source = await readFile(join(root, file), "utf8");
  if (!scopePattern.test(source)) {
    console.error(`${normalized} must start with '// Scope: ...' and '// Excludes: ...' on lines 1-2 (see ui/src/AGENTS.md).`);
    process.exitCode = 1;
  }
}
