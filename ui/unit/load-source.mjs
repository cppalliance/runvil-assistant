import { build } from "esbuild";
import { fileURLToPath } from "node:url";

// Run the same TypeScript modules as the desktop without building Rust,
// starting WebView2 or writing test artifacts into the source tree.
export async function loadSource(name) {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL("../src/", import.meta.url)),
    entryPoints: [name],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
}
