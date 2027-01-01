import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const directory = fileURLToPath(new URL(".", import.meta.url));
const modes = ["pass", "nonzero", "missing", "malformed", "wrong-suite", "wrong-shape", "oversized", "incomplete", "cancelled", "validator-failure"];
for (const platform of ["powershell", "bash"]) test(`${platform} launcher requires a fresh matching success and preserves its caller`, {
  skip: platform === "powershell" ? process.platform !== "win32" : process.platform === "win32",
}, async t => {
  const root = await mkdtemp(join(tmpdir(), "gui launcher "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "selected source with spaces"), bin = join(root, "bin");
  const output = join(source, "target", "gui-test", "project-selection");
  await mkdir(output, { recursive: true }); await mkdir(bin);
  await writeFile(join(output, "unrelated.txt"), "Keep this artifact");
  const record = join(root, "calls.jsonl");
  const fake = join(bin, platform === "powershell" ? "docker.ps1" : "docker");
  if (platform === "powershell") await writeFile(fake, `
$resultPath = Join-Path $env:GUI_TEST_OUTPUT 'result.json'
[IO.File]::AppendAllText($env:LAUNCHER_RECORD, ((@{ args = @($args); starting = (Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json) } | ConvertTo-Json -Compress) + [Environment]::NewLine))
$value = switch ($env:LAUNCHER_MODE) {
  'pass' { '{"passed":true,"suite":"project-selection","native":true}' }
  'nonzero' { '{"passed":true,"suite":"project-selection"}' }
  'malformed' { '{broken' }
  'wrong-suite' { '{"passed":true,"suite":"smoke"}' }
  'wrong-shape' { '[{"passed":true,"suite":"project-selection"}]' }
  'oversized' { '{"passed":true,"suite":"project-selection"}' + (' ' * 65536) }
  'incomplete' { '{"passed":false,"suite":"project-selection","phase":"gui"}' }
}
if ($env:LAUNCHER_MODE -eq 'missing') { Remove-Item -LiteralPath $resultPath }
elseif ($null -ne $value) { [IO.File]::WriteAllText($resultPath, $value) }
if ($env:LAUNCHER_MODE -eq 'nonzero') { exit 7 }
exit 0
`);
  else {
    await writeFile(fake, `#!/usr/bin/env node
const fs = require('node:fs'), vm = require('node:vm');
const args = process.argv.slice(2), output = process.env.GUI_TEST_OUTPUT + '/result.json';
fs.appendFileSync(process.env.LAUNCHER_RECORD, JSON.stringify({ args, starting: args.includes('up') ? JSON.parse(fs.readFileSync(output, 'utf8')) : null }) + String.fromCharCode(10));
const mode = process.env.LAUNCHER_MODE;
if (args.includes('run')) {
  if (mode === 'validator-failure') process.exit(9);
  const state = { argv: ['node', args.at(-1)], exitCode: 0 };
  vm.runInNewContext(args[args.indexOf('-e') + 1], { process: state, console, require: () => ({
    statSync: () => fs.statSync(output), readFileSync: () => fs.readFileSync(output, 'utf8')
  }) });
  process.exit(state.exitCode);
}
const value = { pass: { passed: true, suite: 'project-selection', native: true }, nonzero: { passed: true, suite: 'project-selection' },
  'wrong-suite': { passed: true, suite: 'smoke' }, incomplete: { passed: false, suite: 'project-selection', phase: 'gui' },
  'validator-failure': { passed: true, suite: 'project-selection' } }[mode];
if (mode === 'missing') fs.unlinkSync(output);
else if (mode === 'malformed') fs.writeFileSync(output, '{broken');
else if (mode === 'wrong-shape') fs.writeFileSync(output, JSON.stringify([{ passed: true, suite: 'project-selection' }]));
else if (mode === 'oversized') fs.writeFileSync(output, JSON.stringify({ passed: true, suite: 'project-selection' }) + ' '.repeat(65536));
else if (value) fs.writeFileSync(output, JSON.stringify(value));
process.exit(mode === 'nonzero' ? 7 : 0);
`);
    await chmod(fake, 0o755);
  }
  for (const mode of modes.filter(mode => platform !== "powershell" || mode !== "validator-failure")) {
    await writeFile(record, "");
    await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, suite: "project-selection", native: true }));
    const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, LAUNCHER_MODE: mode, LAUNCHER_RECORD: record,
      GUI_TEST_SOURCE: "original source", GUI_TEST_OUTPUT: "original output", GUI_TEST_SUITE: "original suite" };
    let result;
    if (platform === "powershell") {
      const wrapper = join(root, "invoke.ps1");
      await writeFile(wrapper, `& $args[0] -Suite project-selection -Source $args[1] -Docker $args[2]
$code = $LASTEXITCODE
if ($env:GUI_TEST_SOURCE -cne 'original source' -or $env:GUI_TEST_OUTPUT -cne 'original output' -or $env:GUI_TEST_SUITE -cne 'original suite') { throw 'Caller environment changed' }
exit $code
`);
      result = spawnSync("pwsh", ["-NoProfile", "-File", wrapper, join(directory, "run.ps1"), source, fake], { env, encoding: "utf8", timeout: 15000 });
    } else result = spawnSync("bash", [join(directory, "run.sh"), "project-selection", source], { env, encoding: "utf8", timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, mode === "pass" ? 0 : mode === "nonzero" ? 7 : mode === "validator-failure" ? 9 : 1, platform + " " + mode + "\n" + result.stderr + result.stdout);
    const calls = (await readFile(record, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(calls[0].starting, { passed: false, suite: "project-selection", phase: "starting" });
    assert.ok(calls[0].args.includes("up"));
    if (platform === "bash") {
      assert.equal(calls.length, mode === "nonzero" ? 1 : 2);
      if (calls[1]) for (const flag of ["run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "gui-test"]) assert.ok(calls[1].args.includes(flag));
    }
    assert.equal(await readFile(join(output, "unrelated.txt"), "utf8"), "Keep this artifact");
  }
});
