import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { pickProjectFolder } = await loadSource("shell/project-picker.ts");
const { canQuitAssistant, quitAssistant } = await loadSource("shell/app-quit.ts");

function tauriFixture(t, enabled = true) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousTauri = Object.getOwnPropertyDescriptor(globalThis, "isTauri");
  const calls = [];
  let handler = async () => null;
  globalThis.isTauri = enabled;
  if (enabled) {
    globalThis.window = {
      __TAURI_INTERNALS__: {
        invoke(command, args) {
          calls.push({ command, args });
          return handler(command, args);
        },
      },
    };
  } else {
    globalThis.window = {};
  }
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else delete globalThis.window;
    if (previousTauri) Object.defineProperty(globalThis, "isTauri", previousTauri);
    else delete globalThis.isTauri;
  });
  return {
    calls,
    setHandler(next) {
      handler = next;
    },
  };
}

test("pickProjectFolder returns chosen path, canceled on null, and rejects concurrent calls", async t => {
  const fixture = tauriFixture(t, true);
  let finish;
  fixture.setHandler(() => new Promise(resolve => { finish = resolve; }));

  const pending = pickProjectFolder();
  assert.deepEqual(await pickProjectFolder(), { kind: "busy" });
  assert.deepEqual(fixture.calls, [{ command: "pick_project_folder", args: {} }]);

  finish("/workspace/demo");
  assert.deepEqual(await pending, { kind: "picked", path: "/workspace/demo" });

  fixture.setHandler(async () => null);
  assert.deepEqual(await pickProjectFolder(), { kind: "canceled" });
});

test("pickProjectFolder returns unavailable outside Tauri or on malformed or failed IPC", async t => {
  tauriFixture(t, false);
  assert.deepEqual(await pickProjectFolder(), { kind: "unavailable" });
  assert.equal(canQuitAssistant(), false);
  assert.equal(await quitAssistant(), false);

  const fixture = tauriFixture(t, true);
  for (const invalid of ["", 42, { path: "/bad" }]) {
    fixture.setHandler(async () => invalid);
    assert.deepEqual(await pickProjectFolder(), { kind: "unavailable" });
  }
  fixture.setHandler(async () => { throw Error("ipc lost"); });
  assert.deepEqual(await pickProjectFolder(), { kind: "unavailable" });
});

test("quitAssistant invokes native quit_assistant command inside Tauri", async t => {
  const fixture = tauriFixture(t, true);
  assert.equal(canQuitAssistant(), true);
  fixture.setHandler(async () => undefined);
  assert.equal(await quitAssistant(), true);
  assert.deepEqual(fixture.calls, [{ command: "quit_assistant", args: {} }]);

  fixture.setHandler(async () => { throw Error("denied"); });
  assert.equal(await quitAssistant(), false);
});
