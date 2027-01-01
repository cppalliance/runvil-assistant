import { build } from "esbuild";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";

const outdir = process.argv[2];
await build({
  entryPoints: ["src/app.ts", "src/app.css", { in: "src/transcript/find-regex-worker.ts", out: "find-regex-worker" }],
  outdir,
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
});
await copyFile("src/index.html", join(outdir, "index.html"));
