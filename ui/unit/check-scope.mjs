import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../src/", import.meta.url));
// Rust generates protocol.ts. Every handwritten TypeScript module must declare
// its exact Scope and Excludes boundary at the top of the file (see src/AGENTS.md).
const scopePattern = /^\/\/ Scope: \S.+\r?\n\/\/ Excludes: \S.+/;
const tsCssImportPattern =
  /(?:^|[^.\w$])(?:import\s*(?:["'`][^"'`]*\.css(?:[?#][^"'`]*)?["'`]|\(\s*["'`][^"'`]*\.css(?:[?#][^"'`]*)?["'`])|from\s*["'`][^"'`]*\.css(?:[?#][^"'`]*)?["'`]|require\s*\(\s*["'`][^"'`]*\.css(?:[?#][^"'`]*)?["'`])/i;
const appAllowedLayers = new Set(["reset", "theme", "shell", "chat"]);

function stripJsComments(source) {
  let out = "";
  let quote = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += source[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\"" || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      if (i < source.length) out += "\n";
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      out += " ";
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 1;
          break;
        }
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      continue;
    }
    out += ch;
  }
  return out;
}

function stripCssComments(source) {
  let out = "";
  let quote = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += source[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      out += " ";
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 1;
          break;
        }
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      continue;
    }
    out += ch;
  }
  return out;
}

function containsCssImport(cleanCss) {
  let quote = null;
  for (let i = 0; i < cleanCss.length; i += 1) {
    const ch = cleanCss[i];
    if (quote !== null) {
      if (ch === "\\" && i + 1 < cleanCss.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
      continue;
    }
    if (cleanCss.slice(i, i + 7).toLowerCase() === "@import") {
      const after = cleanCss[i + 7];
      if (after === undefined || !/[a-z0-9_-]/i.test(after)) return true;
    }
  }
  return false;
}

function parseCssTopLevelStatements(cleanCss) {
  const statements = [];
  let i = 0;
  const len = cleanCss.length;

  while (i < len) {
    while (i < len && /\s/.test(cleanCss[i])) i += 1;
    if (i >= len) break;

    const start = i;
    let quote = null;
    let finished = false;

    while (i < len) {
      const ch = cleanCss[i];
      if (quote !== null) {
        if (ch === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === "\\" && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === "\"" || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === ";") {
        statements.push({
          kind: "semicolon",
          prelude: cleanCss.slice(start, i).trim(),
        });
        i += 1;
        finished = true;
        break;
      }
      if (ch === "}") {
        return { error: "unexpected '}' at top level", statements };
      }
      if (ch === "{") {
        const prelude = cleanCss.slice(start, i).trim();
        i += 1;
        const bodyStart = i;
        let depth = 1;
        while (i < len && depth > 0) {
          const bc = cleanCss[i];
          if (quote !== null) {
            if (bc === "\\" && i + 1 < len) {
              i += 2;
              continue;
            }
            if (bc === quote) quote = null;
            i += 1;
            continue;
          }
          if (bc === "\\" && i + 1 < len) {
            i += 2;
            continue;
          }
          if (bc === "\"" || bc === "'") {
            quote = bc;
            i += 1;
            continue;
          }
          if (bc === "{") depth += 1;
          else if (bc === "}") depth -= 1;
          i += 1;
        }
        if (depth !== 0) {
          return { error: `unterminated '{' block for '${prelude}'`, statements };
        }
        statements.push({
          kind: "block",
          prelude,
          body: cleanCss.slice(bodyStart, i - 1),
        });
        finished = true;
        break;
      }
      i += 1;
    }

    if (!finished) {
      return {
        error: `unterminated top-level CSS statement '${cleanCss.slice(start).trim()}'`,
        statements,
      };
    }
  }

  return { error: null, statements };
}

function isCssImportPrelude(prelude) {
  return /^@import(?=$|[^a-z0-9_-])/i.test(prelude);
}

function parseLayerBlockName(prelude) {
  const match = /^@layer(?=\s)(.*)$/is.exec(prelude);
  return match ? match[1].trim() : null;
}

function isValidAppLayerDeclaration(prelude) {
  const list = parseLayerBlockName(prelude);
  if (!list) return false;
  const names = list.split(",").map((name) => name.trim());
  return names.length > 0 && names.every((name) => appAllowedLayers.has(name));
}

function extractCssImportSpecifier(rest) {
  if (rest.slice(0, 4).toLowerCase() === "url(") {
    const inside = rest.slice(4);
    const close = inside.indexOf(")");
    if (close === -1 || inside.slice(close + 1).trim() !== "") return null;
    const arg = inside.slice(0, close).trim();
    if (
      ((arg.startsWith("\"") && arg.endsWith("\"")) ||
        (arg.startsWith("'") && arg.endsWith("'"))) &&
      arg.length >= 2
    ) {
      const inner = arg.slice(1, -1);
      if (inner.includes(arg[0])) return null;
      return inner.trim();
    }
    if (!arg || /[\s"'()]/.test(arg)) return null;
    return arg;
  }
  const first = rest[0];
  if (first === "\"" || first === "'") {
    const after = rest.slice(1);
    const end = after.indexOf(first);
    if (end === -1 || after.slice(end + 1).trim() !== "") return null;
    return after.slice(0, end).trim();
  }
  return null;
}

const areaCssFiles = new Set();
let appCssSource = null;

for (const file of (await readdir(root, { recursive: true })).sort()) {
  const normalized = file.replaceAll("\\", "/");
  if (normalized.endsWith(".ts")) {
    const source = await readFile(join(root, file), "utf8");
    if (normalized !== "protocol.ts" && !scopePattern.test(source)) {
      console.error(`${normalized} must start with '// Scope: ...' and '// Excludes: ...' on lines 1-2 (see ui/src/AGENTS.md).`);
      process.exitCode = 1;
    }
    if (tsCssImportPattern.test(stripJsComments(source))) {
      console.error(`${normalized} must not import .css files; @import feature stylesheets in ui/src/app.css.`);
      process.exitCode = 1;
    }
    continue;
  }
  if (!normalized.endsWith(".css")) continue;
  const source = await readFile(join(root, file), "utf8");
  if (normalized === "app.css") {
    appCssSource = source;
    continue;
  }
  if (!normalized.includes("/")) {
    console.error(`${normalized} is not allowed at ui/src/ root; only app.css sits at root while feature stylesheets live in ui/src/<area>/.`);
    process.exitCode = 1;
    continue;
  }
  if (normalized.split("/").length !== 2) {
    console.error(`${normalized} must live directly under ui/src/<area>/<file>.css (nested subdirectories are not allowed).`);
    process.exitCode = 1;
    continue;
  }
  const cleanCss = stripCssComments(source);
  if (containsCssImport(cleanCss)) {
    console.error(`${normalized} must not contain @import rules; keep all stylesheet @import rules in ui/src/app.css.`);
    process.exitCode = 1;
  }
  const parsed = parseCssTopLevelStatements(cleanCss);
  if (parsed.error !== null) {
    console.error(`${normalized} has invalid CSS structure: ${parsed.error}.`);
    process.exitCode = 1;
  }
  for (const stmt of parsed.statements) {
    if (stmt.kind === "semicolon" && isCssImportPrelude(stmt.prelude)) continue;
    const layerName = stmt.kind === "block" ? parseLayerBlockName(stmt.prelude) : null;
    if (layerName !== "shell" && layerName !== "chat") {
      console.error(`${normalized} has unlayered or invalid top-level CSS statement '${stmt.prelude}'; wrap every rule in '@layer shell { ... }' or '@layer chat { ... }'.`);
      process.exitCode = 1;
    }
  }
  areaCssFiles.add(normalized);
}

if (appCssSource === null) {
  console.error("app.css is missing from ui/src/.");
  process.exitCode = 1;
} else {
  const cleanAppCss = stripCssComments(appCssSource);
  const parsed = parseCssTopLevelStatements(cleanAppCss);
  if (parsed.error !== null) {
    console.error(`app.css has invalid CSS structure: ${parsed.error}.`);
    process.exitCode = 1;
  }
  const importedCss = new Set();
  const externalImportedCss = new Set();
  for (const stmt of parsed.statements) {
    if (stmt.kind === "semicolon" && isCssImportPrelude(stmt.prelude)) {
      const rawTarget = extractCssImportSpecifier(stmt.prelude.slice(7).trim());
      if (rawTarget === null) {
        console.error(`app.css has unsupported @import syntax '${stmt.prelude};'.`);
        process.exitCode = 1;
        continue;
      }
      if (rawTarget === "@runvil/look/tokens.css") {
        if (externalImportedCss.has(rawTarget)) {
          console.error(`app.css has duplicate @import for '${rawTarget}'.`);
          process.exitCode = 1;
        }
        externalImportedCss.add(rawTarget);
        continue;
      }
      if (!rawTarget.startsWith("./")) {
        console.error(`app.css has invalid @import target '${rawTarget}'; expected './<area>/<file>.css'.`);
        process.exitCode = 1;
        continue;
      }
      const target = rawTarget.slice(2);
      const segments = target.split("/");
      if (
        segments.length !== 2 ||
        segments.some((seg) => !seg || seg === "." || seg === "..") ||
        !segments[1].toLowerCase().endsWith(".css") ||
        segments[1].length <= 4
      ) {
        console.error(`app.css has invalid @import target '${rawTarget}'; expected './<area>/<file>.css'.`);
        process.exitCode = 1;
        continue;
      }
      if (importedCss.has(target)) {
        console.error(`app.css has duplicate @import for '${target}'.`);
        process.exitCode = 1;
      }
      importedCss.add(target);
      if (!areaCssFiles.has(target)) {
        console.error(`app.css imports missing stylesheet '${target}'.`);
        process.exitCode = 1;
      }
      continue;
    }
    if (stmt.kind === "semicolon" && isValidAppLayerDeclaration(stmt.prelude)) {
      continue;
    }
    const layerName = stmt.kind === "block" ? parseLayerBlockName(stmt.prelude) : null;
    if (layerName !== null && appAllowedLayers.has(layerName)) {
      if (containsCssImport(stmt.body)) {
        console.error("app.css must not place @import rules inside @layer blocks.");
        process.exitCode = 1;
      }
      continue;
    }
    console.error(`app.css has invalid top-level CSS statement '${stmt.prelude}'; expected '@layer ...;', '@import ...;', or '@layer reset|theme|shell|chat { ... }'.`);
    process.exitCode = 1;
  }
  for (const cssFile of areaCssFiles) {
    if (!importedCss.has(cssFile)) {
      console.error(`${cssFile} is an orphan stylesheet; add @import url("./${cssFile}"); to ui/src/app.css.`);
      process.exitCode = 1;
    }
  }
}
