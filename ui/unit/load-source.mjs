import { build } from "esbuild";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

// Run the same TypeScript modules as the desktop without building Rust,
// starting WebView2 or writing test artifacts into the source tree.
export async function loadSource(name, fixtures) {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL("../src/", import.meta.url)),
    entryPoints: [name],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: fixtures ? [{
      name: "unit-fixtures",
      setup(builder) {
        builder.onResolve({ filter: /^\.\.?\// }, ({ path }) => {
          const fixture = fixtures[path] ?? fixtures["./" + basename(path)];
          if (fixture) return { path: fileURLToPath(new URL(fixture, import.meta.url)) };
        });
      },
    }] : [],
  });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
}
